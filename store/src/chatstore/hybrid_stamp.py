"""The version stamp of the meaning index (C-445 S3, plan 2.6): which model, file, size, prefix, piece size, format and byte order made the vectors.

`vec_meta` (one table in chats.db and one in notebook.sqlite) holds it. At start, when hybrid search is on, a stamp that differs from the stored one (or none at all)
empties the vectors and queues every row again: a model change re-embeds everything, and old vectors are never mixed with new ones.
`array('f')` writes the machine's own byte order, so the order is part of the stamp: a data folder copied to a Mac with the other order is re-embedded, never misread.
"""

from __future__ import annotations

import sqlite3
import sys
from dataclasses import dataclass

from .hybrid_config import DIMENSION
from .hybrid_text import PIECE_CHARS, QUERY_PREFIX

FORMAT_VERSION = "1"  # bump when what a vector means changes (the text that is embedded, the normalisation, the sign code)


@dataclass(frozen=True)
class IndexStamp:
    model_key: str
    model_sha256: str
    dimension: int = DIMENSION
    prefix: str = QUERY_PREFIX
    piece_chars: int = PIECE_CHARS
    format_version: str = FORMAT_VERSION
    byte_order: str = sys.byteorder

    def items(self) -> dict[str, str]:
        return {
            "model_key": self.model_key, "model_sha256": self.model_sha256, "dimension": str(self.dimension), "prefix": self.prefix,
            "piece_chars": str(self.piece_chars), "format": self.format_version, "byte_order": self.byte_order,
        }


KEPT_KEYS = ("private", "private_clean")  # not part of the stamp: the indexer keeps the private chat list in chats.db's vec_meta (hybrid_indexer.py); a new stamp must not erase it


def stored(db: sqlite3.Connection) -> dict[str, str]:
    return {k: v for k, v in db.execute("SELECT key, value FROM vec_meta") if k not in KEPT_KEYS}


def write(db: sqlite3.Connection, stamp: IndexStamp) -> None:
    db.execute("DELETE FROM vec_meta WHERE key NOT IN ('private', 'private_clean')")
    db.executemany("INSERT INTO vec_meta(key, value) VALUES (?, ?)", list(stamp.items().items()))


def current(db: sqlite3.Connection, stamp: IndexStamp) -> bool:
    return stored(db) == stamp.items()
