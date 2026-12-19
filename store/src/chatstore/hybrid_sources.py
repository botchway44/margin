"""The two things the meaning worker embeds, behind one interface (C-445 S3): chat messages (chats.db) and notebook pages (index/notebook.sqlite).

A source knows its queue, how to read the text of one queued row back FROM THE WORD INDEX'S OWN COPY (`docs_fts.content`, `part_text`, never `docs.data`), and how to write the vectors
only if that text is still what the index holds and the chat is not on the private list. Nothing here calls a model.
"""

from __future__ import annotations

import sqlite3
import threading
from collections.abc import Callable, Sequence
from dataclasses import dataclass
from typing import Protocol

from .fts_files import FileIndex
from .hybrid_stamp import IndexStamp, current, write
from .hybrid_vectors import MESSAGES, PAGES, Key, VecTable, VectorIndex


@dataclass(frozen=True)
class Unit:
    """One row to embed. `ts` is the message's timestamp, or the page number for a page (the tie-break key)."""

    key: Key
    conv: str
    ts: float | None
    text: str


class Source(Protocol):
    name: str
    vectors: VectorIndex

    def batch(self, limit: int, backfill: bool) -> list[Key]: ...
    def read(self, key: Key) -> Unit | None: ...
    def commit(self, unit: Unit, pieces: Sequence[tuple[str, Sequence[float]]]) -> bool: ...
    def settle(self, unit: Unit) -> bool: ...
    def gone(self, key: Key) -> None: ...
    def fail(self, key: Key) -> int: ...
    def counts(self) -> tuple[int, int]: ...
    def requeue_all(self) -> None: ...
    def requeue_conv(self, conv: str) -> None: ...
    def purge_conv(self, conv: str) -> None: ...
    def apply_stamp(self, stamp: IndexStamp) -> bool: ...
    def clear(self) -> None: ...


class _Base:
    todo: str
    table: VecTable
    name: str
    _fetch: str  # SELECT conv, ts, text FROM ... WHERE <key>=?
    _all: str  # SELECT <key>, 1 FROM ... (every row that may be embedded)
    _in_conv: str  # the same, for one chat

    def __init__(self, conn: Callable[[], sqlite3.Connection], lock: threading.Lock | threading.RLock, vectors: VectorIndex, is_private: Callable[[str], bool]) -> None:
        self._conn, self._lock, self.vectors, self.is_private = conn, lock, vectors, is_private

    def batch(self, limit: int, backfill: bool) -> list[Key]:
        where = "" if backfill else "WHERE backfill=0"
        with self._lock:
            rows = self._conn().execute(f"SELECT {self.table.key} FROM {self.todo} {where} ORDER BY rowid LIMIT ?", (limit,)).fetchall()
        return [r[0] for r in rows]

    def _row(self, db: sqlite3.Connection, key: Key) -> Unit | None:
        row = db.execute(self._fetch, (key,)).fetchone()
        if row is None:
            return None
        ts = row[1]
        return Unit(key, row[0], float(ts) if isinstance(ts, (int, float)) else None, row[2])

    def read(self, key: Key) -> Unit | None:
        with self._lock:
            return self._row(self._conn(), key)

    def _same(self, unit: Unit) -> Callable[[sqlite3.Connection], bool]:
        def guard(db: sqlite3.Connection) -> bool:  # inside the write's transaction: the text is still the indexed text, and the chat is still not private
            now = self._row(db, unit.key)
            return now is not None and now.text == unit.text and now.conv == unit.conv and not self.is_private(unit.conv)
        return guard

    def _finish(self, unit: Unit) -> Callable[[sqlite3.Connection], None]:
        def finish(db: sqlite3.Connection) -> None:
            db.execute(f"DELETE FROM {self.todo} WHERE {self.table.key}=?", (unit.key,)).close()
            db.execute("DELETE FROM vec_failed WHERE key=?", (str(unit.key),)).close()

        return finish

    def commit(self, unit: Unit, pieces: Sequence[tuple[str, Sequence[float]]]) -> bool:
        return self.vectors.put(unit.key, unit.conv, unit.ts, pieces, self._same(unit), self._finish(unit))

    def settle(self, unit: Unit) -> bool:
        """The text is unchanged: keep the vectors, but bring their chat and time (page number) up to date with the row, in the same guarded transaction. The search routes' filters read them (hybrid_routes.py)."""
        done = self._finish(unit)

        def refresh(db: sqlite3.Connection) -> None:
            db.execute(f"UPDATE {self.table.name} SET conv=?, ts=? WHERE {self.table.key}=?", (unit.conv, unit.ts, unit.key)).close()
            done(db)

        return self.vectors.settle(self._same(unit), refresh)

    def gone(self, key: Key) -> None:
        with self._lock, self._conn() as db:
            db.execute(f"DELETE FROM {self.table.name} WHERE {self.table.key}=?", (key,))
            db.execute(f"DELETE FROM {self.todo} WHERE {self.table.key}=?", (key,))
            db.execute("DELETE FROM vec_failed WHERE key=?", (str(key),))

    def fail(self, key: Key) -> int:
        """One more failed attempt for this row ALONE; the new count."""
        with self._lock, self._conn() as db:
            row = db.execute("INSERT INTO vec_failed(key, attempts) VALUES (?, 1) ON CONFLICT(key) DO UPDATE SET attempts=attempts+1 RETURNING attempts", (str(key),)).fetchone()
        return int(row[0])

    def counts(self) -> tuple[int, int]:
        with self._lock:
            db = self._conn()
            queued = db.execute(f"SELECT COUNT(*) FROM {self.todo}").fetchone()[0]
            embedded = db.execute(f"SELECT COUNT(DISTINCT {self.table.key}) FROM {self.table.name}").fetchone()[0]
        return int(queued), int(embedded)

    def requeue_all(self) -> None:
        with self._lock, self._conn() as db:
            db.execute(f"INSERT OR IGNORE INTO {self.todo}({self.table.key}, backfill) {self._all}")

    def requeue_conv(self, conv: str) -> None:
        with self._lock, self._conn() as db:
            db.execute(f"INSERT OR IGNORE INTO {self.todo}({self.table.key}, backfill) {self._in_conv}", (conv,))

    def purge_conv(self, conv: str) -> None:
        with self._lock, self._conn() as db:
            self._purge(db, conv)

    def _purge(self, db: sqlite3.Connection, conv: str) -> None:
        db.execute(f"DELETE FROM vec_failed WHERE key IN (SELECT CAST({self.table.key} AS TEXT) FROM ({self._in_conv}))", (conv,))
        db.execute(f"DELETE FROM {self.table.name} WHERE conv=?", (conv,))
        db.execute(f"DELETE FROM {self.todo} WHERE {self.table.key} IN (SELECT {self.table.key} FROM ({self._in_conv}))", (conv,))

    def apply_stamp(self, stamp: IndexStamp) -> bool:
        """True when the stored stamp differed: the vectors were emptied and every row queued again, with the new stamp, in ONE transaction."""
        with self._lock, self._conn() as db:
            if current(db, stamp):
                return False
            db.execute(f"DELETE FROM {self.table.name}")
            db.execute(f"INSERT OR IGNORE INTO {self.todo}({self.table.key}, backfill) {self._all}")
            write(db, stamp)
        return True

    def clear(self) -> None:
        """"Remove the meaning index": every vector, the queue, the failure counts and the stamp, in ONE transaction. The private chat list is kept (it is not part of the index); words, chats and pages are not touched.
        With no stamp the next start of the worker sees a different one and queues every row again, so turning it on later rebuilds."""
        with self._lock, self._conn() as db:
            db.execute(f"DELETE FROM {self.table.name}")
            db.execute(f"DELETE FROM {self.todo}")
            db.execute("DELETE FROM vec_failed")
            db.execute("DELETE FROM vec_meta WHERE key NOT IN ('private', 'private_clean')")


class MessageSource(_Base):
    name = "messages"
    todo = "vec_todo"
    table = MESSAGES
    _fetch = "SELECT conv, ts, content FROM docs_fts WHERE mid=? AND kind='message'"
    _all = "SELECT mid, 1 FROM docs_fts WHERE kind='message'"
    _in_conv = "SELECT mid, 1 FROM docs_fts WHERE kind='message' AND conv=?"


class PageSource(_Base):
    name = "pages"
    todo = "part_todo"
    table = PAGES
    _fetch = "SELECT r.conv, r.key, t.text FROM part_rows r JOIN part_text t ON t.rid=r.rid WHERE r.rid=?"
    _all = "SELECT rid, 1 FROM part_text"
    _in_conv = "SELECT rid, 1 FROM part_text WHERE rid IN (SELECT rid FROM part_rows WHERE conv=?)"

    @classmethod
    def of(cls, index: FileIndex, vectors: VectorIndex, is_private: Callable[[str], bool]) -> PageSource:
        conn, lock = index.connection()
        return cls(conn, lock, vectors, is_private)

    def _row(self, db: sqlite3.Connection, key: Key) -> Unit | None:
        row = db.execute(self._fetch, (key,)).fetchone()
        if row is None:
            return None
        try:
            page: float | None = float(row[1])  # the page number: what breaks equal cosines, never a time
        except ValueError:
            page = None
        return Unit(key, row[0], page, row[2])
