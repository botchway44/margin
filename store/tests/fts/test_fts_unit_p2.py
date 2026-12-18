import sqlite3
import pytest
from chatstore.fts import ensure, match_query


def test_match_query_normal():
    result = match_query("hello world")
    assert result == '"hello" "world"'


def test_match_query_stop_words_fallback():
    # If all words are stop words, they are kept (fallback to original words)
    result = match_query("what did")
    assert result is not None
    assert '"' in result


def test_match_query_empty_returns_none():
    result = match_query("")
    assert result is None


def test_match_query_any_word():
    result = match_query("foo bar", any_word=True)
    assert result == '"foo" OR "bar"'


def test_match_query_prefix_last():
    result = match_query("hello world", prefix_last=True)
    assert result == '"hello" "world"*'


def test_ensure_creates_tables(tmp_path):
    db_path = tmp_path / "test.db"
    db = sqlite3.connect(str(db_path))
    db.executescript("""
        CREATE TABLE IF NOT EXISTS docs (
            id TEXT PRIMARY KEY,
            tbl TEXT NOT NULL,
            data TEXT NOT NULL
        );
    """)
    db.execute("INSERT INTO docs (id, tbl, data) VALUES ('c1', 'conversations', '{\"name\": \"My Chat\"}')")
    db.execute("INSERT INTO docs (id, tbl, data) VALUES ('m1', 'messages', '{\"role\": \"user\", \"content\": \"hello\", \"convId\": \"c1\", \"timestamp\": 100}')")
    db.commit()
    ensure(db)
    # Verify tables exist
    tables = [row[0] for row in db.execute("SELECT name FROM sqlite_master WHERE type='table'").fetchall()]
    assert "fts_rows" in tables
    assert "fts_meta" in tables
    # Verify the conversation name was indexed
    rows = db.execute("SELECT content, kind FROM docs_fts").fetchall()
    assert len(rows) >= 1
    contents = [r[0] for r in rows]
    assert any("My Chat" in c for c in contents)
    db.close()
