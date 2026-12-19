"""The two search replies that hybrid search re-ranks (C-445 S4, plan section 3). server.py and notebook_routes.py only call this; nothing else knows about meaning vectors.

    notebook search   GET /api/notebook?conv=&what=search&q=            `found` [{page, score, snippet}]: one notebook PAGE of one chat, the word search's top 8
    message search    GET /api/search/messages?q=&scope=&conv=&from=&to=&limit=   `items` [{id, convId, kind, role, timestamp, snippet, score}], group=message, no cursor

The word search's own list and the meaning list are fused (hybrid_fuse.py: k = 60, the first 50 of each, equal weights). The shapes do not change: same keys, same types; only the order and
`score` (the fused score, 6 digits) change. A hit the word search did not find gets a one-line snippet of 160 characters cut from the text that was embedded.
A cursor, `group=chat`, the chat list's search box and every other read never come here: they stay the word search byte for byte. So does everything when hybrid search is off (no embedder).

Any failure on the meaning side (the model missing, slow, a bug, a vector row gone meanwhile) gives the word search's reply as it was, never an error, and one rate-limited log line that holds
the reason or the exception CLASS, never the question. Privacy: a hit is read back from the word index's own text (`docs_fts`, `part_text`), never from `docs`, so a tool result is never read;
a chat on the private list is never a meaning hit even if a stale vector of it is still there.
"""

from __future__ import annotations

import sqlite3
import threading
from collections.abc import Callable, Sequence

from .db import Store
from .fts import Scope as WorkspaceScope
from .fts import match_query
from .fts_files import FileIndex
from .hybrid_embedder import Embedder
from .hybrid_fuse import tie_sorted, tie_words_first
from .hybrid_indexer import HybridIndexer
from .hybrid_search import OnceLog, Scope, hybrid_search
from .hybrid_text import one_line
from .hybrid_vectors import Restrict, VectorIndex
from .notebook_rank import TOP
from .pager import clamp_limit

SCORE_DIGITS = 6
CHUNK = 500  # ids per `IN (...)`
IN_WORKSPACE = Restrict("conv IN (SELECT id FROM docs WHERE tbl='conversations' AND json_extract(data, '$.workspaceId') IS ?)")  # the same filter fts.py uses for the asking chat's workspace


class HybridRoutes:
    def __init__(self, indexer: HybridIndexer, store: Store, pages: FileIndex | None, log: OnceLog | None = None) -> None:
        self.indexer = indexer
        self.log = log or OnceLog(indexer.log)
        self._store_conn, self._store_lock = store.vectors_access()
        self._pages = pages.connection() if pages is not None else None  # (connection, lock) of the notebook's word index

    # --- the message route ------------------------------------------------------------------------------------

    def messages(self, reply: dict, text: str, convs: list[str], since: float | None, until: float | None, limit: object, scope: WorkspaceScope | None) -> dict:
        """`reply` is the word search's first page (no cursor, group=message). Returns the fused reply, or `reply` itself."""
        embedder = self.indexer.query_embedder()
        if embedder is None or not text.split() or match_query(text) is None:  # no searchable words: nothing is asked of the model, the reply is the word search's (empty), as when off
            return reply
        try:
            fused = self._messages(embedder, reply, text, convs, since, until, limit, scope)
        except Exception as error:  # noqa: BLE001  whatever went wrong on the meaning side, the person still gets the word search
            self.log.off_for_this_query(type(error).__name__)  # the class only: a KeyError's text can be the question itself
            return reply
        return reply if fused is None else fused

    def _messages(self, embedder: Embedder, reply: dict, text: str, convs: list[str], since: float | None, until: float | None, limit: object, scope: WorkspaceScope | None) -> dict | None:
        items = reply.get("items")
        if not isinstance(items, list):
            return None
        by_key = {f"{item['kind']}|{item['id']}": item for item in items}
        restrict = None if scope is None else Restrict(IN_WORKSPACE.sql, (scope.workspace,))
        # the message since/until are times and match message vectors only: a page vector's `ts` is the page number and the notebook route never passes them
        fused = hybrid_search(
            list(by_key), text, embedder, self.indexer.messages.vectors, Scope(convs or None, since, until, restrict), tie_words_first, lambda key: f"message|{key}", self.log,
        )
        if not fused:
            return None
        rows = self._message_rows([key.partition("|")[2] for key, _ in fused if key not in by_key])  # a hit that is gone or private is dropped BEFORE the cut to `limit`, so the page stays full
        cut = clamp_limit(limit, 20)
        out: list[dict] = []
        for key, score in fused:
            if len(out) >= cut:
                break
            if key in by_key:
                out.append({**by_key[key], "score": round(score, SCORE_DIGITS)})
            elif (row := rows.get(key.partition("|")[2])) is not None:
                conv, role, stamp, content = row
                moment = int(stamp) if isinstance(stamp, float) and stamp == int(stamp) else stamp
                out.append({"id": key.partition("|")[2], "convId": conv, "kind": "message", "role": role, "timestamp": moment, "snippet": one_line(content), "score": round(score, SCORE_DIGITS)})
        return {**reply, "items": out, "nextCursor": None, "hasMore": False}

    def _message_rows(self, ids: Sequence[str]) -> dict[str, tuple[str, str, object, str]]:
        """(chat, role, time, text) of messages the word index holds, never one of a chat on the private list."""
        found: dict[str, tuple[str, str, object, str]] = {}
        for start in range(0, len(ids), CHUNK):
            chunk = ids[start : start + CHUNK]
            with self._store_lock:
                rows = self._store_conn().execute(
                    f"SELECT mid, conv, role, ts, content FROM docs_fts WHERE kind='message' AND mid IN ({','.join('?' * len(chunk))})", chunk,
                ).fetchall()
            found.update({mid: (conv, role, ts, content) for mid, conv, role, ts, content in rows if not self.indexer.is_private(conv)})
        return found

    # --- the notebook route -------------------------------------------------------------------------------------

    def notebook(self, conv: str, text: str, found: list[dict]) -> list[dict]:
        """`found` is the word search's pages of this chat (top 8, the substring fallback included). Returns the fused pages, or `found` itself."""
        embedder = self.indexer.query_embedder()
        source = self.indexer.pages
        if embedder is None or source is None or self._pages is None or self.indexer.is_private(conv):
            return found
        try:
            fused = self._notebook(embedder, source.vectors, self._pages, conv, text, found)
        except Exception as error:  # noqa: BLE001
            self.log.off_for_this_query(type(error).__name__)
            return found
        return found if fused is None else fused

    def _notebook(self, embedder: Embedder, vectors: VectorIndex, access: tuple[Callable[[], sqlite3.Connection], threading.Lock], conv: str, text: str, found: list[dict]) -> list[dict] | None:
        connect, lock = access
        numbers = self._pages_of(conv, connect, lock)  # row id -> page number, read before the search
        snippets = {f"{hit['page']:09d}": hit["snippet"] for hit in found}

        def name(rid: object) -> str | None:
            number = numbers.get(rid) if isinstance(rid, int) else None
            return None if number is None else f"{number:09d}"

        fused = hybrid_search(list(snippets), text, embedder, vectors, Scope([conv]), tie_sorted, name, self.log)
        if not fused:
            return None
        top = fused[:TOP]
        rid_of = {number: rid for rid, number in numbers.items()}
        texts = self._page_texts([rid_of[int(key)] for key, _ in top if key not in snippets and int(key) in rid_of], connect, lock)
        out: list[dict] = []
        for key, score in top:
            rid = rid_of.get(int(key))
            snippet = snippets.get(key) or (one_line(texts.get(rid, "")) if rid is not None else "")
            out.append({"page": int(key), "score": round(score, SCORE_DIGITS), "snippet": snippet})
        return out

    @staticmethod
    def _pages_of(conv: str, connect: Callable[[], sqlite3.Connection], lock: threading.Lock) -> dict[int, int]:
        with lock:
            rows = connect().execute("SELECT rid, key FROM part_rows WHERE conv=?", (conv,)).fetchall()
        return {rid: int(key) for rid, key in rows if key.isdigit()}

    @staticmethod
    def _page_texts(rids: Sequence[int], connect: Callable[[], sqlite3.Connection], lock: threading.Lock) -> dict[int, str]:
        found: dict[int, str] = {}
        for start in range(0, len(rids), CHUNK):
            chunk = rids[start : start + CHUNK]
            with lock:
                rows = connect().execute(f"SELECT rid, text FROM part_text WHERE rid IN ({','.join('?' * len(chunk))})", chunk).fetchall()
            found.update(rows)
        return found
