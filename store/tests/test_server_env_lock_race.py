"""A lock that looks stale must not be broken when a fresh one took its place in the meantime (server.env.lock, store and desktop)."""

from __future__ import annotations

import os
import threading
import time
from pathlib import Path

import pytest

from chatstore.firstrun_state import FirstRun


def take_fresh_lock(lock: Path) -> int:
    """Stands in for a second writer: replaces the stale lock with a live one (this process's id) and returns its inode."""
    lock.unlink()
    fd = os.open(lock, os.O_CREAT | os.O_EXCL | os.O_WRONLY, 0o600)
    os.write(fd, f"{os.getpid()}\n".encode())
    os.close(fd)
    return lock.stat().st_ino


def test_a_fresh_lock_taken_during_the_stale_check_gap_is_not_broken(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    env_file, lock = tmp_path / "server.env", tmp_path / "server.env.lock"
    lock.write_text("999999\n")
    os.utime(lock, (time.time() - 100, time.time() - 100))  # stale: old
    monkeypatch.setenv("MARGIN_TEST", "1")
    monkeypatch.setenv("MARGIN_TEST_LOCK_GAP_MS", "800")
    store = FirstRun(tmp_path, server_env=env_file)
    writer = threading.Thread(target=store.set_server_env, args=("MODEL_FILE", "a.gguf"))
    writer.start()
    time.sleep(0.3)  # the writer has judged the old lock stale and is in the gap
    held = take_fresh_lock(lock)
    time.sleep(1.2)  # the gap is over: the writer tried to break "the stale lock"
    assert not env_file.exists(), "the writer got in while another holder had the lock (double hold)"
    assert lock.exists() and lock.stat().st_ino == held, "the holder's lock was destroyed"
    lock.unlink()  # the holder lets go
    writer.join(10)
    assert "MODEL_FILE=a.gguf" in env_file.read_text()


def test_release_leaves_a_lock_that_is_not_ours(tmp_path: Path) -> None:
    """A holder whose lock was broken as stale must not delete the lock of the writer that took over."""
    from chatstore.firstrun_state import env_lock

    env_file, lock = tmp_path / "server.env", tmp_path / "server.env.lock"
    with env_lock(env_file):
        lock.unlink()  # broken by someone else while we were slow
        lock.write_text(f"{os.getpid()}\n")  # and a new writer holds it now
        theirs = lock.stat().st_ino
    assert lock.exists() and lock.stat().st_ino == theirs
