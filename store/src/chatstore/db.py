"""One SQLite table of JSON documents, with the few indexes the UI queries by.

The UI keeps three kinds of document: conversations, messages and groups. Each is a JSON object
with an "id". We store them as-is (so the UI can add fields without a schema change) and index
only the fields it looks things up by.
"""

from __future__ import annotations

import json
import sqlite3
import threading
from collections.abc import Iterable

TABLES = {"conversations", "messages", "groups"}
# Fields the UI queries or sorts by, per table. Anything else is rejected.
FIELDS = {
    "conversations": {"id", "lastModified", "name", "currNode"},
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
"""


class Conflict(Exception):
    """add() of an id that already exists (Dexie raises ConstraintError here)."""


class Store:
    def __init__(self, path: str) -> None:
        self._db = sqlite3.connect(path, check_same_thread=False)
        self._db.execute("PRAGMA journal_mode=WAL")
        self._db.executescript(SCHEMA)
        # One connection is shared by every request thread, and SQLite does not allow two
        # statements on it at once: reads take this lock too, or an overlapping read and write
        # fails with 'bad parameter or other API misuse'.
        self._lock = threading.Lock()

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

    def put(self, table: str, docs: list[dict]) -> None:
        self._check(table)
        with self._lock, self._db:
            self._db.executemany(
                "INSERT OR REPLACE INTO docs (tbl, id, data) VALUES (?, ?, ?)",
                [(table, self._doc_id(d), json.dumps(d)) for d in docs],
            )

    def add(self, table: str, docs: list[dict]) -> None:
        """Insert only. If any id exists, nothing is written and Conflict is raised."""
        self._check(table)
        with self._lock, self._db:
            for d in docs:
                try:
                    self._db.execute(
                        "INSERT INTO docs (tbl, id, data) VALUES (?, ?, ?)",
                        (table, self._doc_id(d), json.dumps(d)),
                    )
                except sqlite3.IntegrityError as error:
                    raise Conflict(self._doc_id(d)) from error

    def delete(self, table: str, ids: list[str]) -> None:
        self._check(table)
        with self._lock, self._db:
            self._db.executemany("DELETE FROM docs WHERE tbl = ? AND id = ?", [(table, i) for i in ids])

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

    def delete_where(self, table: str, field: str, op: str, value: object) -> int:
        where, params = self._where(table, field, op, value)
        with self._lock, self._db:
            return self._db.execute(f"DELETE FROM docs WHERE tbl = ? AND {where}", (table, *params)).rowcount

    def close(self) -> None:
        self._db.close()
