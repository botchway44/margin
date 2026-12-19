"""Meaning vectors in the SQLite files that already hold the word index (C-445, plan docs/plans/hybrid-search.md section 2.1).

Messages: `msg_vecs` in chats.db, removed by a trigger on the `docs` delete, in the delete's own transaction. `vec_todo` is the queue of messages still to embed (S3).
Notebook pages: `part_vecs` in index/notebook.sqlite, removed by `FileIndex.put` / `rebuild` / `forget` in the same transaction that replaces the `parts` row. `part_text` holds the text a page
embeds and `part_todo` is the queue (S3). `vec_meta` (both files) holds the version stamp (hybrid_stamp.py).
A vector is `array('f', L2-normalised).tobytes()` (machine byte order: the byte order is part of the `vec_meta` stamp) (so the dot product is the cosine); `code` is its 384-bit sign code (bit i set when component i > 0).
Standard library only. Ranking is EXACT cosine. The sign-code prefilter exists but is OFF unless a `Prefilter` is passed (see hybrid_config.py): it is
approximate and its loss is not measured yet.
"""

from __future__ import annotations

import math
import sqlite3
import threading
from array import array
from collections.abc import Callable, Sequence
from dataclasses import dataclass
from operator import mul

Key = str | int
CHUNK = 500  # ids per `IN (...)` when the rescore reads vectors back


@dataclass(frozen=True)
class VecTable:
    name: str
    key: str  # the column that names the document: message id or page row id


MESSAGES = VecTable("msg_vecs", "mid")
PAGES = VecTable("part_vecs", "rid")

PART_SCHEMA = (  # created by FileIndex beside `parts`
    "CREATE TABLE IF NOT EXISTS part_vecs (rid INTEGER NOT NULL, piece INTEGER NOT NULL, conv TEXT NOT NULL, ts REAL, textsha TEXT NOT NULL, "
    "vec BLOB NOT NULL, code BLOB NOT NULL, PRIMARY KEY (rid, piece));"
    "CREATE INDEX IF NOT EXISTS part_vecs_conv ON part_vecs (conv);"
    # S3: what a page embeds (the person's words plus the answers, already redacted; never thinking or tool traffic) and the queue of pages still to embed
    "CREATE TABLE IF NOT EXISTS part_text (rid INTEGER PRIMARY KEY, text TEXT NOT NULL);"
    "CREATE TABLE IF NOT EXISTS part_todo (rid INTEGER PRIMARY KEY, backfill INTEGER NOT NULL DEFAULT 0);"
    "CREATE TABLE IF NOT EXISTS vec_meta (key TEXT PRIMARY KEY, value TEXT NOT NULL);"
    "CREATE TABLE IF NOT EXISTS vec_failed (key TEXT PRIMARY KEY, attempts INTEGER NOT NULL);"  # rows that failed ALONE (hybrid_worker.py); dropped from the queue after 3
)
MESSAGE_TABLES = (
    "CREATE TABLE IF NOT EXISTS msg_vecs (mid TEXT NOT NULL, piece INTEGER NOT NULL, conv TEXT NOT NULL, ts REAL, textsha TEXT NOT NULL, "
    "vec BLOB NOT NULL, code BLOB NOT NULL, PRIMARY KEY (mid, piece));"
    "CREATE INDEX IF NOT EXISTS msg_vecs_conv ON msg_vecs (conv);"
    # S3: the queue of messages still to embed (filled by the `docs` triggers in fts.py, only for a message FTS5 indexes); backfill=1 is an old row (migration, new stamp)
    "CREATE TABLE IF NOT EXISTS vec_todo (mid TEXT PRIMARY KEY, backfill INTEGER NOT NULL DEFAULT 0);"
    "CREATE TABLE IF NOT EXISTS vec_meta (key TEXT PRIMARY KEY, value TEXT NOT NULL);"
    "CREATE TABLE IF NOT EXISTS vec_failed (key TEXT PRIMARY KEY, attempts INTEGER NOT NULL);"
)
# fires on the same event as `docs_fts_delete`, in the same transaction; a deleted message loses its vectors and its place in the queue
MESSAGE_DELETE_TRIGGER = (
    "CREATE TRIGGER IF NOT EXISTS docs_vec_delete AFTER DELETE ON docs WHEN old.tbl='messages' BEGIN "
    "DELETE FROM msg_vecs WHERE mid=old.id; DELETE FROM vec_todo WHERE mid=old.id; DELETE FROM vec_failed WHERE key=old.id; END;"
)


def normalise(vector: Sequence[float]) -> array[float]:
    if not all(math.isfinite(x) for x in vector):
        raise ValueError("a vector holds a number that is not finite")
    norm = math.sqrt(sum(x * x for x in vector)) or 1.0
    return array("f", (x / norm for x in vector))


def sign_code(vector: Sequence[float]) -> bytes:
    bits = 0
    for i, x in enumerate(vector):
        if x > 0:
            bits |= 1 << i
    return bits.to_bytes((len(vector) + 7) // 8, "little")


def hamming(a: int, b: int) -> int:
    return (a ^ b).bit_count()


def dot(a: Sequence[float], b: Sequence[float]) -> float:
    return sum(map(mul, a, b))


def load(blob: bytes) -> array[float]:
    out: array[float] = array("f")
    out.frombytes(blob)
    return out


@dataclass(frozen=True)
class Prefilter:
    """Sign-code Hamming picks `keep` nearest pieces, only those get the exact cosine. Used only above `threshold` pieces in scope. APPROXIMATE."""

    threshold: int = 5000
    keep: int = 1000


@dataclass(frozen=True)
class Restrict:
    """One more condition on the vectors' own columns, written by the caller (never by a request): `sql` with `?` marks and its `params`. S4: the chats of one workspace."""

    sql: str
    params: tuple[object, ...] = ()


@dataclass(frozen=True)
class Hit:
    key: Key
    score: float


class VectorIndex:
    def __init__(self, conn: Callable[[], sqlite3.Connection], lock: threading.Lock | threading.RLock, table: VecTable, prefilter: Prefilter | None = None) -> None:
        self._conn, self._lock, self.table, self.prefilter = conn, lock, table, prefilter

    def put(
        self, key: Key, conv: str, ts: float | None, pieces: Sequence[tuple[str, Sequence[float]]],
        guard: Callable[[sqlite3.Connection], bool] | None = None, finish: Callable[[sqlite3.Connection], None] | None = None,
    ) -> bool:
        """Replace every vector of one document with `pieces` ((textsha, vector) per piece, in order). All or nothing. A non-finite number raises ValueError before anything changes.
        `ts` is the message's timestamp; for a PAGE it is the page number, which is what breaks equal cosines (see `search`).
        `guard` runs inside the same lock and transaction, before the write: False writes nothing and returns False (the worker uses it to prove the text it embedded is still the
        indexed text, so a message deleted or changed meanwhile never gets a vector). `finish` runs after the write in the same transaction (the worker takes the row off its queue)."""
        t = self.table
        rows = [(key, i, conv, ts, sha, (v := normalise(vector)).tobytes(), sign_code(v)) for i, (sha, vector) in enumerate(pieces)]
        with self._lock, self._conn() as db:
            if guard is not None and not guard(db):
                return False
            db.execute(f"DELETE FROM {t.name} WHERE {t.key}=?", (key,))
            db.executemany(
                f"INSERT INTO {t.name}({t.key}, piece, conv, ts, textsha, vec, code) VALUES (?, ?, ?, ?, ?, ?, ?)",
                rows,
            )
            if finish is not None:
                finish(db)
        return True

    def settle(self, guard: Callable[[sqlite3.Connection], bool], finish: Callable[[sqlite3.Connection], None]) -> bool:
        """`finish` under `guard`, without writing a vector (the stored pieces already match the text)."""
        with self._lock, self._conn() as db:
            if not guard(db):
                return False
            finish(db)
        return True

    def forget(self, key: Key) -> None:
        with self._lock, self._conn() as db:
            db.execute(f"DELETE FROM {self.table.name} WHERE {self.table.key}=?", (key,))

    def forget_conv(self, conv: str) -> None:
        with self._lock, self._conn() as db:
            db.execute(f"DELETE FROM {self.table.name} WHERE conv=?", (conv,))

    def shas(self, key: Key) -> list[str]:
        """The stamps of a document's stored pieces, in order (the worker skips a document whose text stamps are unchanged)."""
        with self._lock:
            rows = self._conn().execute(f"SELECT textsha FROM {self.table.name} WHERE {self.table.key}=? ORDER BY piece", (key,)).fetchall()
        return [r[0] for r in rows]

    def count(self, convs: Sequence[str] | None = None, since: float | None = None, until: float | None = None, restrict: Restrict | None = None) -> int:
        with self._lock:
            return self._count(convs, since, until, restrict)

    def _count(self, convs: Sequence[str] | None, since: float | None, until: float | None, restrict: Restrict | None = None) -> int:
        where, params = self._where(convs, since, until, restrict)
        return int(self._conn().execute(f"SELECT COUNT(*) FROM {self.table.name} {where}", params).fetchone()[0])

    def _where(self, convs: Sequence[str] | None, since: float | None, until: float | None, restrict: Restrict | None = None) -> tuple[str, list[object]]:
        parts: list[str] = []
        params: list[object] = []
        if restrict is not None:
            parts.append(restrict.sql)
            params.extend(restrict.params)
        if convs is not None:
            parts.append(f"conv IN ({','.join('?' * len(convs))})")
            params.extend(convs)
        if since is not None:
            parts.append("ts >= ?")
            params.append(since)
        if until is not None:
            parts.append("ts < ?")
            params.append(until)
        return ("WHERE " + " AND ".join(parts)) if parts else "", params

    def search(
        self, query: Sequence[float], convs: Sequence[str] | None = None, since: float | None = None, until: float | None = None, limit: int = 50, restrict: Restrict | None = None,
    ) -> list[Hit]:
        """Documents in scope, best piece's cosine first (a tie: the smaller key). `convs` empty list means an empty scope. `restrict`: one more condition of the caller's own."""
        if convs is not None and not convs:
            return []
        q = normalise(query)  # ValueError for a non-finite number
        where, params = self._where(convs, since, until, restrict)
        t = self.table
        with self._lock:  # read under the lock, score outside it: at 20,000 vectors scoring takes about 150 ms and must not block the writers
            db = self._conn()
            if self.prefilter is not None and self._count(convs, since, until, restrict) > self.prefilter.threshold:
                rows = self._rescore_rows(db, q, where, params, self.prefilter.keep)
            else:
                rows = db.execute(f"SELECT {t.key}, vec, conv, ts FROM {t.name} {where}", params).fetchall()
        width = 4 * len(q)
        best: dict[Key, float] = {}
        place: dict[Key, tuple[str, float]] = {}
        for key, blob, conv, ts in rows:
            if len(blob) != width:  # another dimension, or a damaged row: never scored
                continue
            score = dot(q, load(blob))
            if key not in best or score > best[key]:
                best[key] = score
            place[key] = (conv, 0.0 if ts is None else ts)
        # Equal cosines break the way the benchmark does: its reader sorts messages by (conv, timestamp, id) and pages by page number (stored in `ts`), and its ranking is a stable sort.
        order = sorted(best, key=lambda k: (-best[k], place[k][0], place[k][1], str(k) if isinstance(k, str) else f"{k:020d}"))
        return [Hit(k, best[k]) for k in order[:limit]]

    def _rescore_rows(self, db: sqlite3.Connection, q: array[float], where: str, params: list[object], keep: int) -> list[tuple[Key, bytes, str, float | None]]:
        t = self.table
        asked = int.from_bytes(sign_code(q), "little")
        coded = [(hamming(asked, int.from_bytes(code, "little")), rowid) for rowid, code in db.execute(f"SELECT rowid, code FROM {t.name} {where}", params)]
        coded.sort()
        chosen = [rowid for _, rowid in coded[:keep]]
        out: list[tuple[Key, bytes, str, float | None]] = []
        for start in range(0, len(chosen), CHUNK):
            ids = chosen[start : start + CHUNK]
            out.extend(db.execute(f"SELECT {t.key}, vec, conv, ts FROM {t.name} WHERE rowid IN ({','.join('?' * len(ids))})", ids))
        return out
