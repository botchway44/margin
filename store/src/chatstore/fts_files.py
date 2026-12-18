"""A small FTS5 index over the text files the store writes (notebook pages, episode transcripts), in one file beside them.

One row per (chat, key): the key is a page number or an episode number. Two text columns, so the person's own words can
count more than tool output (bm25 column weights). The index is derived data: a chat whose files changed behind its back
(or that was written before the index existed) is rebuilt by its owner (`stamp` says when), and a row is replaced, never
doubled. Whatever is given to `put` must already be redacted by privacy.py: this module never reads a raw message.
Meaning index (C-445 S3): `put` and `rebuild` also take the text a page embeds and queue it (`part_text`, `part_todo`); the vectors a worker makes from it live in `part_vecs`, and every
way a row goes (replace, rebuild, forget) takes its text, queue place and vectors with it. For a page the vector `ts` is the PAGE NUMBER (the tie-break key), never a time.
"""

from __future__ import annotations

import sqlite3
import threading
from collections.abc import Callable
from pathlib import Path

from .fts import match_query, score_of
from .hybrid_vectors import PART_SCHEMA

MINE_WEIGHT = 3.0  # a word the person typed counts this many times a word in an answer or a tool result


class FileIndex:
    def __init__(self, path: Path) -> None:
        self.path = path
        self._db: sqlite3.Connection | None = None
        self._lock = threading.Lock()

    def _conn(self) -> sqlite3.Connection:
        if self._db is None:
            self.path.parent.mkdir(parents=True, exist_ok=True)
            db = sqlite3.connect(self.path, check_same_thread=False)
            db.execute("PRAGMA journal_mode=WAL")
            db.executescript(
                "CREATE VIRTUAL TABLE IF NOT EXISTS parts USING fts5(mine, other, conv UNINDEXED, key UNINDEXED, tokenize='porter unicode61');"
                "CREATE TABLE IF NOT EXISTS part_rows (rid INTEGER PRIMARY KEY, conv TEXT NOT NULL, key TEXT NOT NULL, UNIQUE (conv, key));"
                "CREATE TABLE IF NOT EXISTS stamps (conv TEXT PRIMARY KEY, stamp TEXT NOT NULL);"
                + PART_SCHEMA  # meaning vectors, cleared with the row they belong to (hybrid_vectors.py)
            )
            self._db = db
        return self._db

    def stamp(self, conv: str) -> str | None:
        with self._lock:
            row = self._conn().execute("SELECT stamp FROM stamps WHERE conv=?", (conv,)).fetchone()
        return row[0] if row else None

    def connection(self) -> tuple[Callable[[], sqlite3.Connection], threading.Lock]:
        """The connection and its lock, for the meaning-vector worker (hybrid_sources.py), which reads and writes the vector tables beside `parts`."""
        return self._conn, self._lock

    def put(self, conv: str, key: str, mine: str, other: str, stamp: str | None = None, embed: str | None = None) -> None:
        """`embed`: the text this page gives the meaning index (the person's words plus the answers, already redacted); None or blank: the page is not embedded.
        A page whose `embed` text is unchanged keeps its vectors (or its place in the queue); a changed one loses its old vectors and is queued."""
        with self._lock, self._conn() as db:
            db.execute("DELETE FROM parts WHERE rowid IN (SELECT rid FROM part_rows WHERE conv=? AND key=?)", (conv, key))
            db.execute("INSERT OR IGNORE INTO part_rows(conv, key) VALUES (?, ?)", (conv, key))
            db.execute(
                "INSERT INTO parts(rowid, mine, other, conv, key) SELECT rid, ?, ?, conv, key FROM part_rows WHERE conv=? AND key=?",
                (mine, other, conv, key),
            )
            self._queue(db, conv, key, embed)
            if stamp is not None:
                db.execute("INSERT OR REPLACE INTO stamps(conv, stamp) VALUES (?, ?)", (conv, stamp))

    @staticmethod
    def _queue(db: sqlite3.Connection, conv: str, key: str, embed: str | None) -> None:
        rid = db.execute("SELECT rid FROM part_rows WHERE conv=? AND key=?", (conv, key)).fetchone()[0]
        if embed is None or not embed.strip():
            for table in ("part_vecs", "part_todo", "part_text"):
                db.execute(f"DELETE FROM {table} WHERE rid=?", (rid,))
            db.execute("DELETE FROM vec_failed WHERE key=?", (str(rid),))
            return
        old = db.execute("SELECT text FROM part_text WHERE rid=?", (rid,)).fetchone()
        held = db.execute("SELECT 1 FROM part_vecs WHERE rid=? UNION ALL SELECT 1 FROM part_todo WHERE rid=? LIMIT 1", (rid, rid)).fetchone()
        if old is not None and old[0] == embed and held is not None:
            return  # nothing changed for the meaning index
        db.execute("DELETE FROM part_vecs WHERE rid=?", (rid,))
        db.execute("DELETE FROM vec_failed WHERE key=?", (str(rid),))
        db.execute("INSERT OR REPLACE INTO part_text(rid, text) VALUES (?, ?)", (rid, embed))
        db.execute("INSERT OR REPLACE INTO part_todo(rid, backfill) VALUES (?, 0)", (rid,))

    def rebuild(self, conv: str, rows: dict[str, tuple[str, str]], stamp: str, embeds: dict[str, str | None] | None = None) -> None:
        """Replace everything known about one chat (all or nothing). `embeds`: key -> the text each page gives the meaning index; exactly this chat's rows are queued again
        (as backfill) and the chat's old vectors are dropped, so rebuilding twice gives the same tables."""
        with self._lock, self._conn() as db:
            self._drop(db, conv)
            for key, (mine, other) in rows.items():
                cursor = db.execute("INSERT INTO part_rows(conv, key) VALUES (?, ?)", (conv, key))
                db.execute("INSERT INTO parts(rowid, mine, other, conv, key) VALUES (?, ?, ?, ?, ?)", (cursor.lastrowid, mine, other, conv, key))
                embed = (embeds or {}).get(key)
                if embed is not None and embed.strip():
                    db.execute("INSERT INTO part_text(rid, text) VALUES (?, ?)", (cursor.lastrowid, embed))
                    db.execute("INSERT INTO part_todo(rid, backfill) VALUES (?, 1)", (cursor.lastrowid,))
            db.execute("INSERT OR REPLACE INTO stamps(conv, stamp) VALUES (?, ?)", (conv, stamp))

    @staticmethod
    def _drop(db: sqlite3.Connection, conv: str) -> None:
        rows = "SELECT rid FROM part_rows WHERE conv=?"
        db.execute(f"DELETE FROM parts WHERE rowid IN ({rows})", (conv,))
        db.execute(f"DELETE FROM vec_failed WHERE key IN (SELECT CAST(rid AS TEXT) FROM part_rows WHERE conv=?)", (conv,))
        db.execute(f"DELETE FROM part_todo WHERE rid IN ({rows})", (conv,))
        db.execute(f"DELETE FROM part_text WHERE rid IN ({rows})", (conv,))
        db.execute("DELETE FROM part_vecs WHERE conv=?", (conv,))
        db.execute("DELETE FROM part_rows WHERE conv=?", (conv,))

    def forget(self, conv: str) -> None:
        """Everything this file holds about a chat that no longer exists: its rows, its stamp and its vectors (one transaction)."""
        with self._lock, self._conn() as db:
            self._drop(db, conv)
            db.execute("DELETE FROM stamps WHERE conv=?", (conv,))

    def search(self, text: str, conv: str | None, limit: int) -> list[dict]:
        """Best rows first: conv, key, a score (higher is better) and a short piece of the text around the match.
        Every word must be there; if none of the rows has them all, rows with any word."""
        for any_word in (False, True):
            query = match_query(text, any_word=any_word)
            if query is None:
                return []
            where, params = "parts MATCH ?", [query]
            if conv is not None:
                where += " AND conv = ?"
                params.append(conv)
            with self._lock:
                rows = self._conn().execute(
                    f"SELECT conv, key, bm25(parts, {MINE_WEIGHT}, 1.0), snippet(parts, -1, '', '', '…', 32) FROM parts WHERE {where} ORDER BY 3, rowid LIMIT ?",
                    (*params, limit),
                ).fetchall()
            if rows:
                return [{"conv": r[0], "key": r[1], "score": score_of(r[2]), "snippet": " ".join(r[3].split())} for r in rows]
        return []
