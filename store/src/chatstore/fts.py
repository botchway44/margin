"""Ranked word search over the chat messages with SQLite FTS5 (standard library only, no model, no embeddings).

`docs_fts` is a search index kept in step with the `docs` table by triggers: a message or a chat name is indexed when
it is written, changed or deleted, so nothing has to call the index. The message triggers also queue the message for the meaning index (`vec_todo`, C-445 S3, hybrid_vectors.py) under the SAME condition, so nothing is queued that FTS5 does not hold. It holds only what the person could read in the
chat: the text of user and assistant messages (never tool output or tool arguments, never a synthetic message) and the
chat names. A word the person wrote counts 3 times a word in an answer (USER_WEIGHT, as in the notebook). The index is derived data: an old database gets it filled once on open (`ensure`), safe to repeat.

User text is never given to FTS5 as syntax (`match_query` quotes every word), so quotes, AND, OR, *, : and brackets are
plain words and cannot raise an error.
"""

from __future__ import annotations

from dataclasses import dataclass
import re
import sqlite3
import threading

from .hybrid_vectors import MESSAGE_DELETE_TRIGGER, MESSAGE_TABLES
from .notebook_rank import STOP
from .pager import BadCursor, clamp_limit, decode_cursor, encode_cursor

WORD = re.compile(r"\w+")
MAX_TERMS = 12
MAX_INDEXED_CHARS = 20_000  # a pasted file must not double the database
MAX_CONVS = 500
VERSION = "messages-v1"
TRIGGERS_VERSION = "queue-v3"  # the insert/update triggers also queue a message for the meaning index (hybrid_vectors.py); a file that has older triggers gets these once
OLD_TRIGGERS = ("docs_fts_insert_messages", "docs_fts_update_messages", "docs_fts_insert_conversations", "docs_fts_update_conversations", "docs_fts_delete", "docs_vec_delete")
USER_WEIGHT = 3.0  # a word the person typed counts this many times a word in an answer (the same weight as the notebook, fts_files.py)
MARKS = ("[", "]")

_MESSAGE_OK = ("json_extract({d},'$.role') IN ('user','assistant') AND json_type({d},'$.content')='text' "
               "AND trim(json_extract({d},'$.content'))<>'' AND COALESCE(json_extract({d},'$.isSynthetic'),0)=0")
_NAME_OK = "json_type({d},'$.name')='text' AND trim(json_extract({d},'$.name'))<>''"

SCHEMA = f"""
CREATE TABLE IF NOT EXISTS fts_rows (rid INTEGER PRIMARY KEY, tbl TEXT NOT NULL, id TEXT NOT NULL, UNIQUE (tbl, id));
CREATE TABLE IF NOT EXISTS fts_meta (key TEXT PRIMARY KEY, value TEXT NOT NULL);
CREATE VIRTUAL TABLE IF NOT EXISTS docs_fts USING fts5(
    content, conv UNINDEXED, kind UNINDEXED, role UNINDEXED, ts UNINDEXED, mid UNINDEXED, tokenize='porter unicode61');
""" + MESSAGE_TABLES  # the message triggers also write the meaning-vector queue, so its tables come with the schema


def _fill(table: str, data: str, ident: str, ok: str, text: str, kind: str, role: str, ts: str) -> str:
    """Index one document: its row id comes from fts_rows (so a delete is by rowid, never a scan)."""
    return (f"INSERT INTO docs_fts(rowid, content, conv, kind, role, ts, mid) SELECT rid, {text}, "
            f"{'json_extract(' + data + ',' + chr(39) + '$.convId' + chr(39) + ')' if table == 'messages' else ident}, '{kind}', {role}, {ts}, {ident} "
            f"FROM fts_rows WHERE tbl='{table}' AND id={ident} AND {ok.format(d=data)}")


def _stale(table: str, text: str) -> str:
    """An edited message loses the vectors of its OLD text in the same statement that replaces its word-index row (before it), so a vector never holds text FTS5 no longer holds,
    whether or not a worker ever runs. A message saved again with the same words keeps them (the worker only refreshes its chat and time)."""
    if table != "messages":
        return ""
    stale = f"NOT EXISTS (SELECT 1 FROM docs_fts WHERE rowid IN (SELECT rid FROM fts_rows WHERE tbl='messages' AND id=new.id) AND content IS {text})"
    return f"DELETE FROM msg_vecs WHERE mid=new.id AND {stale}; DELETE FROM vec_failed WHERE key=new.id AND {stale}; "


def _queue(table: str, ok: str) -> str:
    """A message is queued for the meaning index under the SAME condition FTS5 indexes it by, so nothing is queued that the word index does not hold. A message
    that stops qualifying (an update or a replace) loses its vectors and its place in the queue at once."""
    if table != "messages":
        return ""
    here = ok.format(d="new.data")
    gone = f"DELETE FROM msg_vecs WHERE mid=new.id AND NOT ({here}); DELETE FROM vec_todo WHERE mid=new.id AND NOT ({here}); DELETE FROM vec_failed WHERE key=new.id AND NOT ({here}); "  # INSERT too: `INSERT OR REPLACE` is how a put rewrites a message
    return f"{gone}INSERT OR IGNORE INTO vec_todo(mid) SELECT new.id WHERE {here}; "


def _triggers() -> str:
    out = []
    for event in ("INSERT", "UPDATE"):
        for table, ok, text, kind, role, ts in (
            ("messages", _MESSAGE_OK, f"substr(json_extract(new.data,'$.content'),1,{MAX_INDEXED_CHARS})", "message", "json_extract(new.data,'$.role')", "json_extract(new.data,'$.timestamp')"),
            ("conversations", _NAME_OK, f"substr(json_extract(new.data,'$.name'),1,{MAX_INDEXED_CHARS})", "chat", "NULL", "NULL"),
        ):
            out.append(
                f"CREATE TRIGGER IF NOT EXISTS docs_fts_{event.lower()}_{table} AFTER {event} ON docs WHEN new.tbl='{table}' BEGIN "
                f"{_stale(table, text)}DELETE FROM docs_fts WHERE rowid IN (SELECT rid FROM fts_rows WHERE tbl='{table}' AND id=new.id); "
                f"INSERT OR IGNORE INTO fts_rows(tbl, id) VALUES ('{table}', new.id); "
                f"{_fill(table, 'new.data', 'new.id', ok, text, kind, role, ts)}; {_queue(table, ok)}END;"
            )
    out.append(
        "CREATE TRIGGER IF NOT EXISTS docs_fts_delete AFTER DELETE ON docs WHEN old.tbl IN ('messages','conversations') BEGIN "
        "DELETE FROM docs_fts WHERE rowid IN (SELECT rid FROM fts_rows WHERE tbl=old.tbl AND id=old.id); "
        "DELETE FROM fts_rows WHERE tbl=old.tbl AND id=old.id; END;"
    )
    return "\n".join(out)


def ensure(db: sqlite3.Connection) -> None:
    """Create the index and its triggers, and fill it from the documents already there (once; a half-done fill is redone)."""
    db.executescript(SCHEMA)
    queued = db.execute("SELECT value FROM fts_meta WHERE key='triggers'").fetchone() == (TRIGGERS_VERSION,)
    if not queued:  # triggers from before the queue: replaced (DDL only, no long lock); the messages already there are queued below, once
        for name in OLD_TRIGGERS:
            db.execute(f"DROP TRIGGER IF EXISTS {name}")
    db.executescript(_triggers() + MESSAGE_DELETE_TRIGGER)
    filled = db.execute("SELECT value FROM fts_meta WHERE key='version'").fetchone() == (VERSION,)
    if filled and queued:
        return
    if not filled:
        _fill_index(db)
    with db:  # every message the index holds goes into the queue as backfill (one statement); marked done only after, so a crash repeats it
        db.execute("INSERT OR IGNORE INTO vec_todo(mid, backfill) SELECT mid, 1 FROM docs_fts WHERE kind='message'")
        db.execute("INSERT OR REPLACE INTO fts_meta(key, value) VALUES ('triggers', ?)", (TRIGGERS_VERSION,))


def _fill_index(db: sqlite3.Connection) -> None:
    with db:  # one transaction: all of it or none of it
        db.execute("DELETE FROM docs_fts")
        db.execute("DELETE FROM fts_rows")
        db.execute("INSERT INTO fts_rows(tbl, id) SELECT tbl, id FROM docs WHERE tbl IN ('messages','conversations')")
        for table, ok, text, kind, role, ts in (
            ("messages", _MESSAGE_OK, f"substr(json_extract(d.data,'$.content'),1,{MAX_INDEXED_CHARS})", "message", "json_extract(d.data,'$.role')", "json_extract(d.data,'$.timestamp')"),
            ("conversations", _NAME_OK, f"substr(json_extract(d.data,'$.name'),1,{MAX_INDEXED_CHARS})", "chat", "NULL", "NULL"),
        ):
            conv = "json_extract(d.data,'$.convId')" if table == "messages" else "d.id"
            db.execute(
                f"INSERT INTO docs_fts(rowid, content, conv, kind, role, ts, mid) SELECT r.rid, {text}, {conv}, '{kind}', {role}, {ts}, d.id "
                f"FROM docs d JOIN fts_rows r ON r.tbl=d.tbl AND r.id=d.id WHERE d.tbl='{table}' AND {ok.format(d='d.data')}"
            )
        db.execute("INSERT OR REPLACE INTO fts_meta(key, value) VALUES ('version', ?)", (VERSION,))


def match_query(text: str, any_word: bool = False, prefix_last: bool = False) -> str | None:
    """FTS5 MATCH text from what a person typed: every word quoted, filler words ("what did we decide about") left out
    unless nothing else is left. Words are ANDed, or ORed with any_word. prefix_last makes the last word a prefix (typing).
    None when there is no word at all."""
    words = list(dict.fromkeys(w for w in WORD.findall(text)))
    kept = [w for w in words if w.lower() not in STOP] or words
    kept = kept[:MAX_TERMS]
    if not kept:
        return None
    terms = [f'"{w}"' for w in kept]
    if prefix_last:
        terms[-1] += "*"
    return (" OR " if any_word else " ").join(terms)


def score_of(rank: float) -> float:
    """bm25 is negative (lower is better); shown as a positive number, higher is better. FTS5 floors a word found in most
    of a small collection at about zero, so a hit never shows below 0.001."""
    return max(round(-rank, 3), 0.001)


def ranking() -> str:
    """The SQL rank of a hit: bm25, better (lower) when the person wrote the message."""
    return f"bm25(docs_fts) * CASE WHEN role='user' THEN {USER_WEIGHT} ELSE 1.0 END"


def snippets(db: sqlite3.Connection, query: str, rids: list[int], marks: tuple[str, str]) -> dict[int, tuple]:
    """(rowid, message id, chat, kind, role, time, marked snippet) of the given index rows, for the words of `query`."""
    found: dict[int, tuple] = {}
    for start in range(0, len(rids), 500):  # SQLite caps the bound parameters
        chunk = rids[start:start + 500]
        marked = ",".join("?" * len(chunk))
        for row in db.execute(
            f"SELECT rowid, mid, conv, kind, role, ts, snippet(docs_fts, 0, ?, ?, '…', 24) FROM docs_fts WHERE docs_fts MATCH ? AND rowid IN ({marked})",
            (marks[0], marks[1], query, *chunk),
        ):
            found[row[0]] = row
    return found


@dataclass(frozen=True)
class Scope:
    """Only the chats of one workspace (docs/plans/workspaces.md 6.7, owner Q3): what the `search_chats` tool may see. `workspace` is the chat's `workspaceId`;
    None means the chats that have none yet (stored before workspaces). The person's own search dialog sends no scope and searches every chat."""

    workspace: str | None


def _filters(convs: list[str] | None, since: float | None, until: float | None, scope: Scope | None = None) -> tuple[str, list[object]]:
    sql, params = "", []
    if scope is not None:  # in SQL, not a list of ids: a workspace may hold more chats than MAX_CONVS, and `IS ?` also matches "no workspace"
        sql += " AND conv IN (SELECT id FROM docs WHERE tbl='conversations' AND json_extract(data, '$.workspaceId') IS ?)"
        params.append(scope.workspace)
    if convs:
        if len(convs) > MAX_CONVS:
            raise ValueError(f"at most {MAX_CONVS} chats at a time")
        sql += f" AND conv IN ({','.join('?' * len(convs))})"
        params += list(convs)
    if since is not None:
        sql += " AND (kind='chat' OR ts >= ?)"
        params.append(since)
    if until is not None:
        sql += " AND (kind='chat' OR ts < ?)"
        params.append(until)
    return sql, params


def search(db: sqlite3.Connection, lock: threading.Lock, text: str, convs: list[str] | None = None, since: float | None = None,
           until: float | None = None, limit: object = None, cursor: str | None = None, marks: tuple[str, str] = MARKS, scope: Scope | None = None) -> dict:
    """One page of hits, best first (bm25), by keyset: after the (score, row) of the last hit shown. Words are ANDed; if
    that finds nothing on the first page, any word will do. Each hit is a message or a chat name with a marked snippet."""
    size = clamp_limit(limit, 20)
    extra, extra_params = _filters(convs, since, until, scope)
    empty = {"items": [], "nextCursor": None, "hasMore": False}
    after = decode_cursor(cursor) if cursor else None
    if after is not None and (len(after) != 3 or after[2] not in ("all", "any")):
        raise BadCursor("that page marker is not valid; start the list again")
    modes = [after[2]] if after else ["all", "any"]
    for mode in modes:
        query = match_query(text, any_word=mode == "any")
        if query is None:
            return empty
        where = "docs_fts MATCH ?" + extra
        keyed = f"SELECT rowid AS rid, {ranking()} AS r FROM docs_fts WHERE " + where
        params: list[object] = [query, *extra_params]
        if after:
            keyed = f"SELECT rid, r FROM ({keyed}) WHERE r > ? OR (r = ? AND rid > ?)"
            params += [after[0], after[0], after[1]]
        with lock:
            ranked = db.execute(f"{keyed} ORDER BY r, rid LIMIT ?", (*params, size + 1)).fetchall()
            if not ranked:
                continue
            page = ranked[:size]
            rows = snippets(db, query, [r[0] for r in page], marks)
        items = [
            {"id": row[1], "convId": row[2], "kind": row[3], "role": row[4], "timestamp": row[5], "snippet": row[6], "score": score_of(score)}
            for rid, score in page if (row := rows.get(rid))
        ]
        more = len(ranked) > size
        return {"items": items, "nextCursor": encode_cursor([page[-1][1], page[-1][0], mode]) if more else None, "hasMore": more}
    return empty


def chats_matching(text: str) -> tuple[str, list[object]] | None:
    """SQL for the chat list's search box: ids of chats with a message that has every typed word (the last one as a prefix)."""
    query = match_query(text, prefix_last=True)
    if query is None:
        return None
    return "id IN (SELECT conv FROM docs_fts WHERE docs_fts MATCH ? AND kind='message')", [query]
