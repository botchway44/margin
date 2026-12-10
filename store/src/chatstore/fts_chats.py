"""The search dialog's search: the same ranked words as `fts.search`, but one row per CHAT (its best hit), a page of chats at a time.

A person looks for a conversation, not a message, so a chat that says the word fifty times is one row, not fifty.
The rank is the same as the plain message search (bm25 over the same index, the person's words counting more), and the
index is the same one: private tool output and tool arguments are never in it (see fts.py), so they cannot be found here.
"""

from __future__ import annotations

import sqlite3
import threading

from .fts import MARKS, Scope, _filters, match_query, ranking, score_of, snippets
from .pager import BadCursor, clamp_limit, decode_cursor, encode_cursor


def search_chats(db: sqlite3.Connection, lock: threading.Lock, text: str, convs: list[str] | None = None, since: float | None = None,
                 until: float | None = None, limit: object = None, cursor: str | None = None, marks: tuple[str, str] = MARKS,
                 messages_only: bool = False, scope: Scope | None = None) -> dict:
    """One page of chats, best first, by keyset on (best rank, chat). Words are ANDed; if that finds nothing on the first
    page, any word will do. messages_only leaves chat names out. Each row is the chat's best hit: a message (or the chat's name) with a marked snippet."""
    size = clamp_limit(limit, 20)
    extra, extra_params = _filters(convs, since, until, scope)
    if messages_only:  # a chat's name is not what was said in it
        extra += " AND kind='message'"
    empty = {"items": [], "nextCursor": None, "hasMore": False}
    after = decode_cursor(cursor) if cursor else None
    if after is not None and (len(after) != 3 or after[2] not in ("all", "any")):
        raise BadCursor("that page marker is not valid; start the list again")
    for mode in [after[2]] if after else ["all", "any"]:
        query = match_query(text, any_word=mode == "any")
        if query is None:
            return empty
        # the bare column `rid` of a MIN() row is the row that holds the minimum: the chat's best hit
        # (MATERIALIZED: bm25() only works where the full-text query runs, not once SQLite folds it into the GROUP BY)
        sql = (f"WITH hits AS MATERIALIZED (SELECT rowid AS rid, conv, {ranking()} AS r FROM docs_fts WHERE docs_fts MATCH ?{extra}) "
               "SELECT conv, rid, MIN(r) AS best FROM hits GROUP BY conv")
        params: list[object] = [query, *extra_params]
        if after:
            sql += " HAVING best > ? OR (best = ? AND conv > ?)"
            params += [after[0], after[0], after[1]]
        with lock:
            ranked = db.execute(f"{sql} ORDER BY best, conv LIMIT ?", (*params, size + 1)).fetchall()
            if not ranked:
                continue
            page = ranked[:size]
            rows = snippets(db, query, [r[1] for r in page], marks)
        items = [
            {"id": row[1], "convId": row[2], "kind": row[3], "role": row[4], "timestamp": row[5], "snippet": row[6], "score": score_of(best)}
            for conv, rid, best in page if (row := rows.get(rid))
        ]
        more = len(ranked) > size
        return {"items": items, "nextCursor": encode_cursor([page[-1][2], page[-1][0], mode]) if more else None, "hasMore": more}
    return empty
