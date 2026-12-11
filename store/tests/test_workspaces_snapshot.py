"""Test that the planner reads a consistent snapshot of the database, not a torn copy."""

import json
import sqlite3
import threading
import time
from pathlib import Path

import pytest

from chatstore.workspaces_plan import read_conversations


def test_read_conversations_sees_only_committed_rows_while_a_write_transaction_is_open(tmp_path: Path):
    """The planner must read a consistent snapshot: if a writer holds a transaction open, the planner sees only committed rows."""
    db_path = tmp_path / "chats.db"
    
    # Create the database with initial data
    db = sqlite3.connect(db_path)
    db.execute("CREATE TABLE docs (tbl TEXT, id TEXT, data TEXT)")
    db.execute("INSERT INTO docs VALUES ('conversations', 'conv1', '{\"id\": \"conv1\", \"name\": \"First\"}')")
    db.commit()
    db.close()
    
    # Start a writer thread that holds a transaction open
    writer_started = threading.Event()
    writer_done = threading.Event()
    
    def writer():
        writer_db = sqlite3.connect(db_path)
        writer_db.execute("BEGIN IMMEDIATE")
        writer_db.execute("INSERT INTO docs VALUES ('conversations', 'conv2', '{\"id\": \"conv2\", \"name\": \"Second\"}')")
        writer_started.set()
        # Hold the transaction open for a bit
        time.sleep(0.5)
        writer_db.commit()
        writer_db.close()
        writer_done.set()
    
    thread = threading.Thread(target=writer)
    thread.start()
    
    # Wait for the writer to start its transaction
    writer_started.wait()
    
    # Now read conversations while the writer's transaction is still open
    # The planner should see only conv1 (committed), not conv2 (uncommitted)
    result = read_conversations(tmp_path)
    
    # Wait for the writer to finish
    thread.join()
    
    # The planner should have seen only the committed row
    assert "conv1" in result
    assert "conv2" not in result  # uncommitted row should not be visible
    assert result["conv1"]["name"] == "First"


def test_read_conversations_does_not_raise_on_concurrent_writes(tmp_path: Path):
    """The planner should not raise an exception when reading while another connection is writing."""
    db_path = tmp_path / "chats.db"
    
    # Create the database
    db = sqlite3.connect(db_path)
    db.execute("CREATE TABLE docs (tbl TEXT, id TEXT, data TEXT)")
    db.execute("INSERT INTO docs VALUES ('conversations', 'conv1', '{\"id\": \"conv1\", \"name\": \"First\"}')")
    db.commit()
    db.close()
    
    # Start a writer thread that does multiple writes
    errors = []
    
    def writer():
        try:
            writer_db = sqlite3.connect(db_path)
            for i in range(10):
                writer_db.execute("BEGIN IMMEDIATE")
                writer_db.execute(f"INSERT INTO docs VALUES ('conversations', 'conv{i}', '{{\"id\": \"conv{i}\", \"name\": \"Conv {i}\"}}')")
                writer_db.commit()
                time.sleep(0.01)
            writer_db.close()
        except Exception as e:
            errors.append(e)
    
    thread = threading.Thread(target=writer)
    thread.start()
    
    # Read while the writer is active - should not raise
    try:
        result = read_conversations(tmp_path)
        # Should succeed and see at least the initial row
        assert "conv1" in result
    except Exception as e:
        pytest.fail(f"read_conversations raised an exception: {e}")
    finally:
        thread.join()
    
    assert not errors, f"Writer thread had errors: {errors}"


def test_read_conversations_handles_wal_mode(tmp_path: Path):
    """The planner should work correctly with WAL mode enabled."""
    db_path = tmp_path / "chats.db"
    
    # Create the database with WAL mode
    db = sqlite3.connect(db_path)
    db.execute("PRAGMA journal_mode=WAL")
    db.execute("CREATE TABLE docs (tbl TEXT, id TEXT, data TEXT)")
    db.execute("INSERT INTO docs VALUES ('conversations', 'conv1', '{\"id\": \"conv1\", \"name\": \"First\"}')")
    db.commit()
    
    # Start a writer that adds more data
    writer_db = sqlite3.connect(db_path)
    writer_db.execute("BEGIN IMMEDIATE")
    writer_db.execute("INSERT INTO docs VALUES ('conversations', 'conv2', '{\"id\": \"conv2\", \"name\": \"Second\"}')")
    # Don't commit yet
    
    # Read while writer has uncommitted changes
    result = read_conversations(tmp_path)
    
    # Should see only committed data
    assert "conv1" in result
    assert "conv2" not in result
    
    # Now commit and read again
    writer_db.commit()
    writer_db.close()
    
    result2 = read_conversations(tmp_path)
    assert "conv1" in result2
    assert "conv2" in result2
    
    db.close()
