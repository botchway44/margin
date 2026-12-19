import sqlite3
import pytest
from chatstore.fts import _fill, _triggers, SCHEMA, _MESSAGE_OK, _NAME_OK, MAX_INDEXED_CHARS


@pytest.fixture
def db(tmp_path):
    """In-memory DB with the FTS schema, a docs table, and the triggers installed."""
    conn = sqlite3.connect(":memory:")
    conn.executescript(SCHEMA)
    conn.execute("CREATE TABLE docs (tbl TEXT NOT NULL, id TEXT NOT NULL, data TEXT NOT NULL)")
    conn.executescript(_triggers())
    return conn


def test_triggers_produces_five_triggers(db):
    """_triggers() returns SQL that creates 4 upsert triggers (INSERT/UPDATE × messages/conversations) + 1 delete trigger."""
    sql = _triggers()
    assert sql.count("CREATE TRIGGER") == 5
    assert "docs_fts_insert_messages" in sql
    assert "docs_fts_update_messages" in sql
    assert "docs_fts_insert_conversations" in sql
    assert "docs_fts_update_conversations" in sql
    assert "docs_fts_delete" in sql


def test_triggers_indexes_user_message(db):
    """Inserting a user message into docs triggers indexing into docs_fts."""
    db.execute(
        "INSERT INTO docs(tbl, id, data) VALUES ('messages', 'm1', ?)",
        ('{"role":"user","content":"hello world","convId":"c1","timestamp":1000}',),
    )
    row = db.execute("SELECT content, kind, role, conv FROM docs_fts").fetchone()
    assert row is not None
    assert row[0] == "hello world"
    assert row[1] == "message"
    assert row[2] == "user"
    assert row[3] == "c1"


def test_triggers_skips_tool_message(db):
    """A message with role 'tool' does not satisfy _MESSAGE_OK, so nothing is indexed."""
    db.execute(
        "INSERT INTO docs(tbl, id, data) VALUES ('messages', 'm2', ?)",
        ('{"role":"tool","content":"tool output","convId":"c1","timestamp":2000}',),
    )
    count = db.execute("SELECT COUNT(*) FROM docs_fts").fetchone()[0]
    assert count == 0


def test_triggers_delete_removes_index(db):
    """Deleting a message from docs removes it from docs_fts via the delete trigger."""
    db.execute(
        "INSERT INTO docs(tbl, id, data) VALUES ('messages', 'm3', ?)",
        ('{"role":"assistant","content":"goodbye","convId":"c1","timestamp":3000}',),
    )
    assert db.execute("SELECT COUNT(*) FROM docs_fts").fetchone()[0] == 1
    db.execute("DELETE FROM docs WHERE id='m3'")
    assert db.execute("SELECT COUNT(*) FROM docs_fts").fetchone()[0] == 0


def test_fill_returns_insert_sql(db):
    """_fill() returns a valid INSERT…SELECT string with the correct table, kind, and ok-filter."""
    result = _fill(
        "messages", "new.data", "new.id", _MESSAGE_OK,
        f"substr(json_extract(new.data,'$.content'),1,{MAX_INDEXED_CHARS})",
        "message", "json_extract(new.data,'$.role')", "json_extract(new.data,'$.timestamp')",
    )
    assert result.startswith("INSERT INTO docs_fts(rowid, content, conv, kind, role, ts, mid) SELECT rid,")
    assert "FROM fts_rows" in result
    assert "'message'" in result
    assert "json_extract(new.data,'$.role')" in result
    assert _MESSAGE_OK.format(d="new.data") in result


def test_fill_conversations_uses_ident_as_conv(db):
    """For conversations, _fill uses the ident (id) as the conv column, not json_extract of convId."""
    result = _fill(
        "conversations", "new.data", "new.id", _NAME_OK,
        f"substr(json_extract(new.data,'$.name'),1,{MAX_INDEXED_CHARS})",
        "chat", "NULL", "NULL",
    )
    # conv column should be new.id (the ident), not a json_extract of $.convId
    assert "json_extract(new.data,'$.convId')" not in result
    assert "'chat'" in result
    assert _NAME_OK.format(d="new.data") in result
