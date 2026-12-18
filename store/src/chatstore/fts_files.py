"""A small FTS5 index over the text files the store writes (notebook pages, episode transcripts), in one file beside them.

One row per (chat, key): the key is a page number or an episode number. Two text columns, so the person's own words can
count more than tool output (bm25 column weights). The index is derived data: a chat whose files changed behind its back
(or that was written before the index existed) is rebuilt by its owner (`stamp` says when), and a row is replaced, never
doubled. Whatever is given to `put` must already be redacted by privacy.py: this module never reads a raw message.
"""

from __future__ import annotations

import sqlite3
import threading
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

    def put(self, conv: str, key: str, mine: str, other: str, stamp: str | None = None) -> None:
        with self._lock, self._conn() as db:
            db.execute("DELETE FROM parts WHERE rowid IN (SELECT rid FROM part_rows WHERE conv=? AND key=?)", (conv, key))
            db.execute("DELETE FROM part_vecs WHERE rid IN (SELECT rid FROM part_rows WHERE conv=? AND key=?)", (conv, key))
            db.execute("INSERT OR IGNORE INTO part_rows(conv, key) VALUES (?, ?)", (conv, key))
            db.execute(
                "INSERT INTO parts(rowid, mine, other, conv, key) SELECT rid, ?, ?, conv, key FROM part_rows WHERE conv=? AND key=?",
                (mine, other, conv, key),
            )
            if stamp is not None:
                db.execute("INSERT OR REPLACE INTO stamps(conv, stamp) VALUES (?, ?)", (conv, stamp))

    def rebuild(self, conv: str, rows: dict[str, tuple[str, str]], stamp: str) -> None:
        """Replace everything known about one chat (all or nothing)."""
        with self._lock, self._conn() as db:
            db.execute("DELETE FROM parts WHERE rowid IN (SELECT rid FROM part_rows WHERE conv=?)", (conv,))
            db.execute("DELETE FROM part_vecs WHERE conv=?", (conv,))
            db.execute("DELETE FROM part_rows WHERE conv=?", (conv,))
            for key, (mine, other) in rows.items():
                cursor = db.execute("INSERT INTO part_rows(conv, key) VALUES (?, ?)", (conv, key))
                db.execute("INSERT INTO parts(rowid, mine, other, conv, key) VALUES (?, ?, ?, ?, ?)", (cursor.lastrowid, mine, other, conv, key))
            db.execute("INSERT OR REPLACE INTO stamps(conv, stamp) VALUES (?, ?)", (conv, stamp))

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
