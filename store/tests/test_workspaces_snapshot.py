"""Test that the planner reads a consistent snapshot of the database, not a torn copy."""

import hashlib
import json
import shutil
import sqlite3
import threading
from pathlib import Path

import pytest

from chatstore.workspaces_plan import read_conversations


def test_read_conversations_does_not_write_to_database(tmp_path: Path):
    """The planner must never write to the database, even when a WAL file is present."""
    db_path = tmp_path / "chats.db"
    wal_path = tmp_path / "chats.db-wal"

    # Create database in WAL mode with some data
    db = sqlite3.connect(db_path)
    db.execute("PRAGMA journal_mode=WAL")
    db.execute("CREATE TABLE docs (tbl TEXT, id TEXT, data TEXT)")
    db.execute("INSERT INTO docs VALUES ('conversations', 'conv1', '{\"id\": \"conv1\", \"name\": \"First\"}')")
    db.commit()

    # Write more data to create WAL content
    db.execute("INSERT INTO docs VALUES ('conversations', 'conv2', '{\"id\": \"conv2\", \"name\": \"Second\"}')")
    db.commit()
    db.close()

    # Copy the files to a separate location to simulate a crash scenario
    copy_dir = tmp_path / "copy"
    copy_dir.mkdir()
    shutil.copy2(db_path, copy_dir / "chats.db")
    if wal_path.exists():
        shutil.copy2(wal_path, copy_dir / "chats.db-wal")

    # Record the state before reading
    db_hash_before = hashlib.sha256((copy_dir / "chats.db").read_bytes()).hexdigest()
    wal_exists_before = (copy_dir / "chats.db-wal").exists()
    wal_hash_before = hashlib.sha256((copy_dir / "chats.db-wal").read_bytes()).hexdigest() if wal_exists_before else None

    # Read conversations - this should NOT modify the files
    result = read_conversations(copy_dir)

    # Verify the database file is unchanged
    db_hash_after = hashlib.sha256((copy_dir / "chats.db").read_bytes()).hexdigest()
    assert db_hash_before == db_hash_after, "Database file was modified by read_conversations"

    # Verify the WAL file is unchanged (or still doesn't exist)
    wal_exists_after = (copy_dir / "chats.db-wal").exists()
    assert wal_exists_before == wal_exists_after, "WAL file existence changed"

    if wal_exists_before and wal_hash_before:
        wal_hash_after = hashlib.sha256((copy_dir / "chats.db-wal").read_bytes()).hexdigest()
        assert wal_hash_before == wal_hash_after, "WAL file was modified by read_conversations"

    # Verify we can still read the rows
    assert "conv1" in result
    assert result["conv1"]["name"] == "First"
    assert "conv2" in result
    assert result["conv2"]["name"] == "Second"


def test_read_conversations_snapshot_is_consistent_during_concurrent_writes(tmp_path: Path):
    """The planner must see a consistent snapshot: row count never goes backwards and every read is valid."""
    db_path = tmp_path / "chats.db"

    # Create the database
    db = sqlite3.connect(db_path)
    db.execute("CREATE TABLE docs (tbl TEXT, id TEXT, data TEXT)")
    db.execute("INSERT INTO docs VALUES ('conversations', 'conv0', '{\"id\": \"conv0\", \"name\": \"Initial\"}')")
    db.commit()
    db.close()

    # Track the row counts we see
    observed_counts = []
    errors = []
    writer_done = threading.Event()
    writer_started = threading.Event()

    def writer():
        """Continuously add rows in a loop."""
        try:
            writer_db = sqlite3.connect(db_path)
            writer_started.set()
            for i in range(1, 50):
                writer_db.execute("BEGIN IMMEDIATE")
                writer_db.execute(f"INSERT INTO docs VALUES ('conversations', 'conv{i}', '{{\"id\": \"conv{i}\", \"name\": \"Conv {i}\"}}')")
                writer_db.commit()
            writer_db.close()
        except sqlite3.Error as e:
            errors.append(e)
        finally:
            writer_done.set()

    def reader():
        """Read multiple times while writer is active."""
        try:
            for _ in range(20):
                result = read_conversations(tmp_path)
                # Verify the result is valid
                assert isinstance(result, dict)
                count = len(result)
                observed_counts.append(count)

                # Verify we can access the data
                for conv_id, conv_data in result.items():
                    assert isinstance(conv_id, str)
                    assert isinstance(conv_data, dict)
                    assert "id" in conv_data
                    assert "name" in conv_data
        except sqlite3.Error as e:
            errors.append(e)

    # Start writer thread
    writer_thread = threading.Thread(target=writer)
    writer_thread.start()

    # Wait for writer to start
    writer_started.wait()

    # Start reader thread
    reader_thread = threading.Thread(target=reader)
    reader_thread.start()

    # Wait for both to complete
    reader_thread.join()
    writer_done.wait()
    writer_thread.join()

    # Check no errors occurred
    assert not errors, f"Errors occurred: {errors}"

    # Verify row count never goes backwards (snapshot consistency)
    for i in range(1, len(observed_counts)):
        assert observed_counts[i] >= observed_counts[i-1], f"Row count went backwards: {observed_counts}"

    # Verify we saw some growth
    assert len(observed_counts) > 0
    assert max(observed_counts) > 1, "Should have seen more than just the initial row"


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
        writer_done.wait()
        writer_db.commit()
        writer_db.close()

    thread = threading.Thread(target=writer)
    thread.start()

    # Wait for the writer to start its transaction
    writer_started.wait()

    # Now read conversations while the writer's transaction is still open
    # The planner should see only conv1 (committed), not conv2 (uncommitted)
    result = read_conversations(tmp_path)

    # Signal the writer to finish
    writer_done.set()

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
    writer_done = threading.Event()

    def writer():
        try:
            writer_db = sqlite3.connect(db_path)
            for i in range(10):
                writer_db.execute("BEGIN IMMEDIATE")
                writer_db.execute(f"INSERT INTO docs VALUES ('conversations', 'conv{i}', '{{\"id\": \"conv{i}\", \"name\": \"Conv {i}\"}}')")
                writer_db.commit()
            writer_db.close()
        except sqlite3.Error as e:
            errors.append(e)
        finally:
            writer_done.set()

    thread = threading.Thread(target=writer)
    thread.start()

    # Read while the writer is active - should not raise
    try:
        result = read_conversations(tmp_path)
        # Should succeed and see at least the initial row
        assert "conv1" in result
    except sqlite3.Error as e:
        pytest.fail(f"read_conversations raised an exception: {e}")
    finally:
        writer_done.wait()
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