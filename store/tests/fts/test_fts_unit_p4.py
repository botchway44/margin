import sqlite3
import pytest
from chatstore.fts import ensure, snippets, Scope, MARKS


@pytest.fixture
def db(tmp_path):
    conn = sqlite3.connect(str(tmp_path / "test.db"))
    conn.executescript("""
        CREATE TABLE docs (
            id TEXT PRIMARY KEY,
            tbl TEXT NOT NULL,
            data TEXT NOT NULL
        );
    """)
    ensure(conn)
    return conn


def test_snippets_normal(db):
    db.execute(
        "INSERT INTO docs (id, tbl, data) VALUES (?, ?, ?)",
        ("m1", "messages", '{"role":"user","content":"hello world","convId":"c1","timestamp":1.0}'),
    )
    db.commit()
    row = db.execute("SELECT rid FROM fts_rows WHERE tbl='messages' AND id='m1'").fetchone()
    rid = row[0]
    result = snippets(db, '"hello" "world"', [rid], MARKS)
    assert rid in result
    assert result[rid][1] == "m1"
    assert result[rid][2] == "c1"
    assert result[rid][3] == "message"
    assert result[rid][4] == "user"
    assert "hello" in result[rid][6]
    assert "world" in result[rid][6]


def test_snippets_empty_rids(db):
    result = snippets(db, '"hello"', [], MARKS)
    assert result == {}


def test_snippets_no_match(db):
    db.execute(
        "INSERT INTO docs (id, tbl, data) VALUES (?, ?, ?)",
        ("m1", "messages", '{"role":"user","content":"hello world","convId":"c1","timestamp":1.0}'),
    )
    db.commit()
    row = db.execute("SELECT rid FROM fts_rows WHERE tbl='messages' AND id='m1'").fetchone()
    rid = row[0]
    result = snippets(db, '"nonexistent"', [rid], MARKS)
    assert result == {}


def test_snippets_skips_tool_messages(db):
    db.execute(
        "INSERT INTO docs (id, tbl, data) VALUES (?, ?, ?)",
        ("m1", "messages", '{"role":"tool","content":"tool output","convId":"c1","timestamp":1.0}'),
    )
    db.commit()
    row = db.execute("SELECT rid FROM fts_rows WHERE tbl='messages' AND id='m1'").fetchone()
    rid = row[0]
    result = snippets(db, '"tool" "output"', [rid], MARKS)
    assert result == {}


def test_scope_with_workspace():
    scope = Scope(workspace="ws1")
    assert scope.workspace == "ws1"


def test_scope_without_workspace():
    scope = Scope(workspace=None)
    assert scope.workspace is None
