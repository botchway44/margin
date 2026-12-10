import sqlite3
import threading
import pytest
from chatstore.fts import _filters, search, ensure, Scope, MAX_CONVS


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


def test_filters_empty(db):
    sql, params = _filters(None, None, None)
    assert sql == ""
    assert params == []


def test_filters_with_convs_and_since(db):
    sql, params = _filters(["conv1", "conv2"], 1000.0, None)
    assert "conv IN" in sql
    assert "ts >=" in sql
    assert params == ["conv1", "conv2", 1000.0]


def test_filters_too_many_convs(db):
    with pytest.raises(ValueError, match="at most"):
        _filters([f"conv{i}" for i in range(MAX_CONVS + 1)], None, None)


def test_filters_with_scope(db):
    scope = Scope(workspace="ws1")
    sql, params = _filters(None, None, None, scope)
    assert "workspaceId" in sql
    assert params == ["ws1"]


def test_search_basic(db):
    lock = threading.Lock()
    with db:
        db.execute(
            "INSERT INTO docs VALUES (?, ?, ?)",
            ("conv1", "conversations", '{"name": "Python Programming", "convId": "conv1"}')
        )
        db.execute(
            "INSERT INTO docs VALUES (?, ?, ?)",
            ("msg1", "messages", '{"role": "user", "content": "How do I learn Python?", "convId": "conv1", "timestamp": 1000}')
        )
    ensure(db)
    result = search(db, lock, "Python")
    assert "items" in result
    assert len(result["items"]) > 0
    assert result["items"][0]["kind"] in ("message", "chat")


def test_search_no_results(db):
    lock = threading.Lock()
    result = search(db, lock, "nonexistentterm")
    assert result["items"] == []
    assert result["nextCursor"] is None
    assert result["hasMore"] is False


def test_search_empty_query(db):
    lock = threading.Lock()
    result = search(db, lock, "")
    assert result["items"] == []
    assert result["nextCursor"] is None
    assert result["hasMore"] is False
