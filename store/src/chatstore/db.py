"""One SQLite table of JSON documents, with the few indexes the UI queries by.

The UI keeps three kinds of document: conversations, messages and groups. Each is a JSON object
with an "id". We store them as-is (so the UI can add fields without a schema change) and index
only the fields it looks things up by.
"""

from __future__ import annotations

import json
import sqlite3
import threading
from collections.abc import Callable, Iterable, Iterator
from contextlib import contextmanager
from typing import Protocol

from . import fts, fts_chats
from .db_patch import ExpectFailed, Op, matches, merge
from .pager import MAX_PAGE, clamp_limit, decode_cursor, encode_cursor

TABLES = {"conversations", "messages", "groups"}
# Fields the UI queries or sorts by, per table. Anything else is rejected.
FIELDS = {
    "conversations": {"id", "lastModified", "name", "currNode", "forkedFromConversationId", "workspaceId"},
    "messages": {"id", "convId", "timestamp", "type", "role", "parent"},
    "groups": {"id", "name", "updatedAt"},
}

SCHEMA = """
CREATE TABLE IF NOT EXISTS docs (
    tbl TEXT NOT NULL,
    id TEXT NOT NULL,
    data TEXT NOT NULL,
    PRIMARY KEY (tbl, id)
) WITHOUT ROWID;
CREATE INDEX IF NOT EXISTS docs_message_conv ON docs (tbl, json_extract(data, '$.convId'));
CREATE INDEX IF NOT EXISTS docs_message_time ON docs (tbl, json_extract(data, '$.timestamp'));
CREATE INDEX IF NOT EXISTS docs_conv_modified ON docs (tbl, json_extract(data, '$.lastModified'));
CREATE INDEX IF NOT EXISTS docs_name ON docs (tbl, json_extract(data, '$.name'));
CREATE INDEX IF NOT EXISTS docs_conv_workspace ON docs (tbl, json_extract(data, '$.workspaceId'));
"""


__all__ = ["MAX_PAGE", "Conflict", "Store", "TABLES", "FIELDS"]


class Conflict(Exception):
    """add() of an id that already exists (Dexie raises ConstraintError here)."""


class ConversationRules(Protocol):
    """What happens to a conversation as it is written (workspaces.py): its workspace is set, a data-folder `cwd` is dropped. It may raise
    ValueError to refuse the write; nothing is written then."""

    def prepare(self, docs: list[dict], stored: dict[str, dict]) -> list[dict]: ...

    def changed(self, ids: list[str] | None) -> None:
        """These conversations were written or deleted (None: any of them was): forget anything remembered about them."""

    def discard(self) -> None:
        """The write that `prepare` was for failed: undo what `prepare` made outside the database."""


class Store:
    def __init__(self, path: str) -> None:
        self._db = sqlite3.connect(path, check_same_thread=False)
        self._db.execute("PRAGMA journal_mode=WAL")
        self._db.executescript(SCHEMA)
        fts.ensure(self._db)  # the search index (created, and filled from documents that were there before it) and the meaning-vector tables and queue (hybrid_vectors.py)
        # One connection is shared by every request thread, and SQLite does not allow two
        # statements on it at once: reads take this lock too, or an overlapping read and write
        # fails with 'bad parameter or other API misuse'.
        self._lock = threading.Lock()
        self._rules: ConversationRules | None = None
        self._ran = threading.local()  # per thread: did `prepare` run in this step (only then is there anything to take back)
        self._writer = threading.Lock()  # not reentrant, and not the connection's lock: read, prepare and write of a conversation are one step

    @property
    def rules(self) -> ConversationRules | None:
        return self._rules

    def bind_rules(self, rules: ConversationRules | None) -> None:
        """Run `rules` on every conversation this store writes from now on (put and add), so no way of making a chat can skip them."""
        self._rules = rules

    def _ruled(self, table: str, docs: list[dict]) -> list[dict]:
        if table != "conversations" or self._rules is None:
            return docs
        ids = [self._doc_id(d) for d in docs]
        stored = {d["id"]: d for d in self.get_many("conversations", ids) if d}
        self._ran.prepared = True  # from here a failed write must take back what `prepare` makes
        return self._rules.prepare(docs, stored)

    @contextmanager
    def _step(self, table: str) -> Iterator[None]:
        """Reading what is stored, preparing the documents and writing them are ONE step for conversations: two writers cannot both decide a chat is
        new. If the write fails, whatever `prepare` made outside the database (an implicit workspace) is taken back."""
        if table != "conversations" or self._rules is None:
            yield
            return
        with self._writer:
            self._ran.prepared = False
            try:
                yield
            except BaseException:
                if self._ran.prepared:  # a patch, or an add refused before `prepare`, made nothing: it must not take back another write's workspace
                    self._rules.discard()
                raise

    def _changed(self, table: str, ids: list[str] | None) -> None:
        if table == "conversations" and self._rules is not None:
            self._rules.changed(ids)

    def _check(self, table: str, field: str | None = None) -> None:
        if table not in TABLES:
            raise ValueError(f"unknown table: {table}")
        if field is not None and field not in FIELDS[table]:
            raise ValueError(f"cannot query {table}.{field}")

    @staticmethod
    def _doc_id(doc: dict[str, object]) -> str:
        value = doc.get("id")
        if not isinstance(value, str) or not value:
            raise ValueError("every document needs a string id")
        return value

    def all(self, table: str, order: str | None = None, descending: bool = False) -> list[dict]:
        self._check(table, order)
        sql = "SELECT data FROM docs WHERE tbl = ?"
        if order:
            sql += f" ORDER BY json_extract(data, '$.{order}') {'DESC' if descending else 'ASC'}"
        with self._lock:
            return [json.loads(r[0]) for r in self._db.execute(sql, (table,))]

    def page(
        self,
        table: str,
        order: str,
        descending: bool = True,
        limit: object = None,
        cursor: str | None = None,
        only: str | None = None,
        archived: bool | None = None,
        runs: bool | None = None,
        name_contains: str | None = None,
        name_only: bool = False,
    ) -> dict:
        """One page of a table, by keyset: rows after `cursor` in (order, id) order, at most `limit` (never over MAX_PAGE).

        only: "pinned" or "grouped" keeps just those chats. archived=False drops filed-away chats; runs=False drops the
        chats a scheduled run made. name_contains matches the chat name, case-insensitively, as plain text, or words in the chat's messages (fts.py);
        with name_only it matches the name alone (the search dialog finds chats by what was said through search_chats)."""
        self._check(table, order)
        size = clamp_limit(limit)
        key = f"COALESCE(json_extract(data, '$.{order}'), 0)"
        sign = "<" if descending else ">"
        where, params = ["tbl = ?"], [table]
        if cursor:
            value, last = (decode_cursor(cursor) + [""])[:2]
            where.append(f"({key} {sign} ? OR ({key} = ? AND id {sign} ?))")
            params += [value, value, str(last)]
        if only == "pinned":
            where.append("json_extract(data, '$.pinned') = 1")
        elif only == "grouped":
            where.append("json_extract(data, '$.groupId') IS NOT NULL")
        elif only is not None:
            raise ValueError("only is pinned or grouped")
        if archived is False:
            where.append("COALESCE(json_extract(data, '$.archived'), 0) = 0")
        if runs is False:
            where.append("(json_extract(data, '$.scheduledRun') IS NULL OR json_extract(data, '$.scheduledRun') = 0)")
        if name_contains:
            escaped = name_contains.replace("\\", "\\\\").replace("%", "\\%").replace("_", "\\_")
            name_like = "LOWER(COALESCE(json_extract(data, '$.name'), '')) LIKE ? ESCAPE '\\'"
            in_chat = fts.chats_matching(name_contains) if table == "conversations" and not name_only else None  # words inside the chat too
            where.append(f"({name_like} OR {in_chat[0]})" if in_chat else name_like)
            params += [f"%{escaped.lower()}%", *(in_chat[1] if in_chat else [])]
        direction = "DESC" if descending else "ASC"
        sql = f"SELECT data, {key} FROM docs WHERE {' AND '.join(where)} ORDER BY {key} {direction}, id {direction} LIMIT ?"
        with self._lock:
            rows = self._db.execute(sql, (*params, size + 1)).fetchall()
        items = [json.loads(r[0]) for r in rows[:size]]
        more = len(rows) > size
        return {
            "items": items,
            "nextCursor": encode_cursor([rows[size - 1][1], items[-1]["id"]]) if more else None,
            "hasMore": more,
        }

    def search_messages(
        self, text: str, convs: list[str] | None = None, since: float | None = None, until: float | None = None,
        limit: object = None, cursor: str | None = None, marks: tuple[str, str] = fts.MARKS, scope: fts.Scope | None = None,
    ) -> dict:
        """Ranked words search over what the person could read in every chat (see fts.py): a page of hits with snippets. `scope`: only one workspace's chats."""
        return fts.search(self._db, self._lock, text, convs, since, until, limit, cursor, marks, scope)

    def search_chats(
        self, text: str, convs: list[str] | None = None, since: float | None = None, until: float | None = None,
        limit: object = None, cursor: str | None = None, marks: tuple[str, str] = fts.MARKS, messages_only: bool = False,
        scope: fts.Scope | None = None,
    ) -> dict:
        """The same ranked words search, one row per chat (its best hit), a page of chats at a time (fts_chats.py)."""
        return fts_chats.search_chats(self._db, self._lock, text, convs, since, until, limit, cursor, marks, messages_only, scope)

    def get_many(self, table: str, ids: Iterable[str]) -> list[dict | None]:
        self._check(table)
        found: dict[str, dict] = {}
        ids = list(ids)
        for start in range(0, len(ids), 500):  # SQLite has a limit on bound parameters
            chunk = ids[start : start + 500]
            marks = ",".join("?" * len(chunk))
            with self._lock:
                rows = self._db.execute(
                    f"SELECT id, data FROM docs WHERE tbl = ? AND id IN ({marks})", (table, *chunk)
                ).fetchall()
            for row in rows:
                found[row[0]] = json.loads(row[1])
        return [found.get(i) for i in ids]

    def count_messages(self, conv: str, roles: tuple[str, ...]) -> int:
        """How many messages of this chat have one of these roles (an indexed count: nothing is parsed)."""
        marks = ",".join("?" * len(roles))
        with self._lock:
            row = self._db.execute(f"SELECT COUNT(*) FROM docs WHERE tbl = 'messages' AND json_extract(data, '$.convId') = ? AND json_extract(data, '$.role') IN ({marks})",
                                   (conv, *roles)).fetchone()
        return int(row[0])

    def count_messages_bulk(self, conv_ids: list[str]) -> dict[str, int]:
        """Count messages for many conversations in one query. Returns {id: count} for every requested id.

        Unknown ids get 0. Raises ValueError if more than 500 ids are given.
        """
        if len(conv_ids) > 500:
            raise ValueError(f"count_messages_bulk: at most 500 ids allowed, got {len(conv_ids)}")
        if not conv_ids:
            return {}
        marks = ",".join("?" * len(conv_ids))
        with self._lock:
            rows = self._db.execute(
                f"SELECT json_extract(data, '$.convId') AS cid, COUNT(*) AS n FROM docs WHERE tbl = 'messages' AND json_extract(data, '$.convId') IN ({marks}) GROUP BY cid",
                tuple(conv_ids),
            ).fetchall()
        counts: dict[str, int] = {cid: int(n) for cid, n in rows}
        # Ensure every requested id is present (0 if not found)
        for cid in conv_ids:
            if cid not in counts:
                counts[cid] = 0
        return counts

    def root_message_id(self, conv: str) -> str | None:
        """The id of a chat's root marker (type root, no parent), or None. One pass over the chat's index entries, nothing parsed but two fields."""
        with self._lock:
            row = self._db.execute(
                "SELECT id FROM docs WHERE tbl = 'messages' AND json_extract(data, '$.convId') = ? AND json_extract(data, '$.type') = 'root' LIMIT 1", (conv,)
            ).fetchone()
        return None if row is None else str(row[0])

    def newest_message_id(self, conv: str) -> str | None:
        """The id of a chat's newest message by time (the leaf a chat without a current node falls back to), or None."""
        with self._lock:
            row = self._db.execute(
                "SELECT id FROM docs WHERE tbl = 'messages' AND json_extract(data, '$.convId') = ? ORDER BY json_extract(data, '$.timestamp') DESC, id DESC LIMIT 1", (conv,)
            ).fetchone()
        return None if row is None else str(row[0])

    def messages_containing(self, role: str, text: str) -> list[dict]:
        """Messages of one role whose JSON holds `text` (a plain substring, never a pattern). For one-time lookups such as the job-parent backfill."""
        escaped = text.replace("\\", "\\\\").replace("%", "\\%").replace("_", "\\_")
        with self._lock:
            rows = self._db.execute("SELECT data FROM docs WHERE tbl = 'messages' AND json_extract(data, '$.role') = ? AND data LIKE ? ESCAPE '\\'",
                                    (role, f"%{escaped}%")).fetchall()
        return [json.loads(r[0]) for r in rows]

    def put(self, table: str, docs: list[dict]) -> None:
        self._check(table)
        with self._step(table):
            docs = self._ruled(table, docs)
            with self._lock, self._db:
                self._db.executemany(
                    "INSERT OR REPLACE INTO docs (tbl, id, data) VALUES (?, ?, ?)",
                    [(table, self._doc_id(d), json.dumps(d)) for d in docs],
                )
        self._changed(table, [self._doc_id(d) for d in docs])

    def add(self, table: str, docs: list[dict]) -> None:
        """Insert only. If any id exists, nothing is written and Conflict is raised."""
        self._check(table)
        with self._step(table):
            for taken in self.get_many(table, [self._doc_id(d) for d in docs]):
                if taken is not None:
                    raise Conflict(taken["id"])  # before the rules run: a refused add makes no workspace
            docs = self._ruled(table, docs)
            with self._lock, self._db:
                for d in docs:
                    try:
                        self._db.execute(
                            "INSERT INTO docs (tbl, id, data) VALUES (?, ?, ?)",
                            (table, self._doc_id(d), json.dumps(d)),
                        )
                    except sqlite3.IntegrityError as error:
                        raise Conflict(self._doc_id(d)) from error
        self._changed(table, [self._doc_id(d) for d in docs])

    def patch(self, table: str, ops: list[Op]) -> list[dict | None]:
        """Change named fields of existing rows (db_patch.py), in order, in ONE transaction: a missing row is skipped (None), an `expect` that
        differs raises ExpectFailed and nothing of the batch stays. Returns each row after its merge. Conversations take `_writer` then `_lock`,
        the order `put` uses, so the two cannot deadlock. The workspace rules do not run: a patch never changes `workspaceId` or `cwd`."""
        self._check(table)
        done: list[dict | None] = []
        with self._step(table), self._lock, self._db:  # `with self._db` rolls the batch back when an ExpectFailed or ValueError leaves it
            for index, op in enumerate(ops):
                row = self._db.execute("SELECT data FROM docs WHERE tbl = ? AND id = ?", (table, op.id)).fetchone()
                if row is None:
                    done.append(None)
                    continue
                doc = json.loads(row[0])
                if not matches(doc, op):
                    raise ExpectFailed(index, {name: doc.get(name) for name in op.expect})
                doc = merge(doc, op)
                self._db.execute("UPDATE docs SET data = ? WHERE tbl = ? AND id = ?", (json.dumps(doc), table, op.id))
                done.append(doc)
        self._changed(table, [op.id for op, doc in zip(ops, done) if doc is not None])
        return done

    def delete(self, table: str, ids: list[str]) -> None:
        self._check(table)
        with self._lock, self._db:
            self._db.executemany("DELETE FROM docs WHERE tbl = ? AND id = ?", [(table, i) for i in ids])
        self._changed(table, list(ids))

    def _where(self, table: str, field: str, op: str, value: object) -> tuple[str, list[object]]:
        self._check(table, field)
        column = "id" if field == "id" else f"json_extract(data, '$.{field}')"
        if op == "eq":
            return f"{column} = ?", [value]
        if op == "gte":
            return f"{column} >= ?", [value]
        if op == "lt":
            return f"{column} < ?", [value]
        if op == "between":
            if not isinstance(value, dict):
                raise ValueError("'between' needs {from, to, includeFrom, includeTo}")
            low = ">=" if value.get("includeFrom", True) else ">"
            high = "<=" if value.get("includeTo", False) else "<"
            return f"{column} {low} ? AND {column} {high} ?", [value["from"], value["to"]]
        if op == "in":
            if not isinstance(value, list):
                raise ValueError("'in' needs a list")
            return f"{column} IN ({','.join('?' * len(value))})", list(value)
        raise ValueError(f"unknown operator: {op}")

    def query(self, table: str, field: str, op: str, value: object, sort: str | None = None) -> list[dict]:
        where, params = self._where(table, field, op, value)
        sql = f"SELECT data FROM docs WHERE tbl = ? AND {where}"
        if sort:
            self._check(table, sort)
            sql += f" ORDER BY json_extract(data, '$.{sort}')"
        with self._lock:
            return [json.loads(r[0]) for r in self._db.execute(sql, (table, *params))]

    def delete_where_ids(self, table: str, field: str, op: str, value: object) -> list[str]:
        """Delete what matches and hand back the ids that went, from the same statement (`RETURNING`): a caller that cleans up after the deleted rows cannot miss one written meanwhile."""
        where, params = self._where(table, field, op, value)
        with self._lock, self._db:
            ids = [r[0] for r in self._db.execute(f"DELETE FROM docs WHERE tbl = ? AND {where} RETURNING id", (table, *params)).fetchall()]
        self._changed(table, None)
        return ids

    def delete_where(self, table: str, field: str, op: str, value: object) -> int:
        return len(self.delete_where_ids(table, field, op, value))

    def knows(self, conv: str) -> bool:
        """Is there a conversation row with this id? (The test every derived search file uses for "does this chat still exist".)"""
        return self.get_many("conversations", [conv])[0] is not None

    def vectors_access(self) -> tuple[Callable[[], sqlite3.Connection], threading.Lock]:
        """The connection and its lock, for the meaning-vector worker (hybrid_sources.py): it reads `docs_fts` and writes `msg_vecs` and `vec_todo` through the same lock as every request."""
        return (lambda: self._db), self._lock

    def close(self) -> None:
        self._db.close()
