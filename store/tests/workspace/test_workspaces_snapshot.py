"""Test that the planner reads a consistent snapshot of the database, not a torn copy."""

import hashlib
import shutil
import sqlite3
from pathlib import Path

import pytest

from chatstore.workspaces_plan import read_conversations


def test_read_conversations_healthy_database_reads_same_rows(tmp_path: Path):
    """A healthy database reads the same rows as before."""
    db_path = tmp_path / "chats.db"

    # Create database with some data
    db = sqlite3.connect(db_path)
    db.execute("CREATE TABLE docs (tbl TEXT, id TEXT, data TEXT)")
    db.execute("INSERT INTO docs VALUES ('conversations', 'conv1', '{\"id\": \"conv1\", \"name\": \"First\"}')")
    db.execute("INSERT INTO docs VALUES ('conversations', 'conv2', '{\"id\": \"conv2\", \"name\": \"Second\"}')")
    db.commit()
    db.close()

    result = read_conversations(tmp_path)

    assert "conv1" in result
    assert result["conv1"]["name"] == "First"
    assert "conv2" in result
    assert result["conv2"]["name"] == "Second"


def test_read_conversations_live_files_unchanged(tmp_path: Path):
    """The live files (sha256 of chats.db and the -wal file, and whether the -wal exists) are byte-identical before and after a normal read."""
    db_path = tmp_path / "chats.db"
    wal_path = tmp_path / "chats.db-wal"

    # Create database in WAL mode with some data
    db = sqlite3.connect(db_path)
    db.execute("PRAGMA journal_mode=WAL")
    db.execute("CREATE TABLE docs (tbl TEXT, id TEXT, data TEXT)")
    db.execute("INSERT INTO docs VALUES ('conversations', 'conv1', '{\"id\": \"conv1\", \"name\": \"First\"}')")
    db.commit()
    db.close()

    # Record state before reading
    db_hash_before = hashlib.sha256(db_path.read_bytes()).hexdigest()
    wal_exists_before = wal_path.exists()
    wal_hash_before = hashlib.sha256(wal_path.read_bytes()).hexdigest() if wal_exists_before else None

    # Read conversations
    result = read_conversations(tmp_path)

    # Verify the database file is unchanged
    db_hash_after = hashlib.sha256(db_path.read_bytes()).hexdigest()
    assert db_hash_before == db_hash_after, "Database file was modified by read_conversations"

    # Verify the WAL file is unchanged (or still doesn't exist)
    wal_exists_after = wal_path.exists()
    assert wal_exists_before == wal_exists_after, "WAL file existence changed"

    if wal_exists_before and wal_hash_before:
        wal_hash_after = hashlib.sha256(wal_path.read_bytes()).hexdigest()
        assert wal_hash_before == wal_hash_after, "WAL file was modified by read_conversations"

    # Verify we can still read the rows
    assert "conv1" in result
    assert result["conv1"]["name"] == "First"


def test_read_conversations_torn_copy_detected_and_retried(tmp_path: Path, monkeypatch):
    """When the database changes during copy, the first attempt is discarded and the second attempt returns the new row too."""
    db_path = tmp_path / "chats.db"

    # Create database with initial data
    db = sqlite3.connect(db_path)
    db.execute("CREATE TABLE docs (tbl TEXT, id TEXT, data TEXT)")
    db.execute("INSERT INTO docs VALUES ('conversations', 'conv1', '{\"id\": \"conv1\", \"name\": \"First\"}')")
    db.commit()
    db.close()

    # Monkeypatch shutil.copyfile to add a row on the FIRST copy of chats.db only
    original_copyfile = shutil.copyfile
    first_copy_done = [False]

    def patched_copyfile(src, dst, **kwargs):
        result = original_copyfile(src, dst, **kwargs)
        # On the first copy of chats.db only, add a new row to the SOURCE database
        if not first_copy_done[0] and Path(src).name == "chats.db":
            first_copy_done[0] = True
            # Write to the source database in WAL mode
            writer_db = sqlite3.connect(src)
            writer_db.execute("PRAGMA journal_mode=WAL")
            writer_db.execute("INSERT INTO docs VALUES ('conversations', 'conv2', '{\"id\": \"conv2\", \"name\": \"Second\"}')")
            writer_db.commit()
            writer_db.close()
        return result

    monkeypatch.setattr(shutil, "copyfile", patched_copyfile)

    # Read conversations - should detect the change and retry
    result = read_conversations(tmp_path, wait_seconds=0)

    # Should see both rows (the second attempt sees the new row)
    assert "conv1" in result
    assert result["conv1"]["name"] == "First"
    assert "conv2" in result
    assert result["conv2"]["name"] == "Second"


def test_read_conversations_raises_after_five_failed_attempts(tmp_path: Path, monkeypatch):
    """A database that changes on EVERY attempt raises the clear error after 5 attempts."""
    db_path = tmp_path / "chats.db"

    # Create database with initial data
    db = sqlite3.connect(db_path)
    db.execute("CREATE TABLE docs (tbl TEXT, id TEXT, data TEXT)")
    db.execute("INSERT INTO docs VALUES ('conversations', 'conv1', '{\"id\": \"conv1\", \"name\": \"First\"}')")
    db.commit()
    db.close()

    # Monkeypatch shutil.copyfile to add a row on EVERY copy of chats.db
    original_copyfile = shutil.copyfile
    attempt_count = [0]

    def patched_copyfile(src, dst, **kwargs):
        result = original_copyfile(src, dst, **kwargs)
        # On every copy of chats.db, add a new row to the SOURCE database
        if Path(src).name == "chats.db":
            attempt_count[0] += 1
            # Write to the source database in WAL mode
            writer_db = sqlite3.connect(src)
            writer_db.execute("PRAGMA journal_mode=WAL")
            writer_db.execute(f"INSERT INTO docs VALUES ('conversations', 'conv{attempt_count[0] + 1}', '{{\"id\": \"conv{attempt_count[0] + 1}\", \"name\": \"Conv {attempt_count[0] + 1}\"}}')")
            writer_db.commit()
            writer_db.close()
        return result

    monkeypatch.setattr(shutil, "copyfile", patched_copyfile)

    # Read conversations - should raise after 5 attempts
    with pytest.raises(RuntimeError, match="chat database kept changing while it was read"):
        read_conversations(tmp_path, wait_seconds=0)

    # Should have tried 5 times
    assert attempt_count[0] == 5, f"Expected 5 attempts, got {attempt_count[0]}"
