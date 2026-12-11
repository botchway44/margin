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
    os.link(lock, lock.with_name(lock.name + ".keep"))  # keep the old file alive: Linux hands a freed inode number straight to the next new file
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
        os.link(lock, lock.with_name(lock.name + ".keep"))  # keep our file alive so the next one cannot get its inode number back (Linux reuses freed ones)
        lock.unlink()  # broken by someone else while we were slow
        lock.write_text(f"{os.getpid()}\n")  # and a new writer holds it now
        theirs = lock.stat().st_ino
    assert lock.exists() and lock.stat().st_ino == theirs


def test_taking_the_lock_removes_old_temp_files_of_dead_writers_only(tmp_path: Path) -> None:
    import subprocess

    done = subprocess.Popen(["true"])
    done.wait()
    dead = done.pid  # a process id that is gone
    old = time.time() - 100
    gone_old = tmp_path / f"server.env.{dead}.1700000000000.tmp"  # a kill -9 left this one
    fresh_dead = tmp_path / f"server.env.{dead}.1800000000000.tmp"  # could still be a write in flight
    live_old = tmp_path / f"server.env.{os.getpid()}.1700000000000.tmp"  # its process is alive
    other = tmp_path / "server.env.keep"
    for path in (gone_old, fresh_dead, live_old, other):
        path.write_text("x")
    for path in (gone_old, live_old):
        os.utime(path, (old, old))
    FirstRun(tmp_path, server_env=tmp_path / "server.env").set_server_env("MODEL_FILE", "a.gguf")
    assert not gone_old.exists()
    assert fresh_dead.exists() and live_old.exists() and other.exists()


HUGE_PID = 2**32 + 1  # no process can have this id; os.kill refuses it with OverflowError


def test_a_temp_file_with_an_impossible_process_id_does_not_break_saving(tmp_path: Path) -> None:
    old = time.time() - 100
    odd_old = tmp_path / f"server.env.{HUGE_PID}.1.tmp"
    odd_fresh = tmp_path / f"server.env.{HUGE_PID + 1}.1.tmp"
    for path in (odd_old, odd_fresh):
        path.write_text("x")
    os.utime(odd_old, (old, old))
    FirstRun(tmp_path, server_env=tmp_path / "server.env").set_server_env("MODEL_FILE", "a.gguf")
    assert "MODEL_FILE=a.gguf" in (tmp_path / "server.env").read_text()
    assert not odd_old.exists(), "no process can own it and it is old: swept"
    assert odd_fresh.exists(), "a fresh one is left alone like any other"


@pytest.mark.parametrize("content", [f"{HUGE_PID}\n", "99999999999999999999999\n", "-1\n", "0\n"])
def test_a_lock_holding_an_impossible_process_id_does_not_break_saving(tmp_path: Path, content: str) -> None:
    lock = tmp_path / "server.env.lock"
    lock.write_text(content)
    old = time.time() - 100  # a nonsense id with an old file is stale by age at the latest
    os.utime(lock, (old, old))
    FirstRun(tmp_path, server_env=tmp_path / "server.env").set_server_env("MODEL_FILE", "a.gguf")
    assert "MODEL_FILE=a.gguf" in (tmp_path / "server.env").read_text()


def test_a_fresh_lock_with_a_process_id_nothing_can_have_is_broken(tmp_path: Path) -> None:
    lock = tmp_path / "server.env.lock"
    lock.write_text(f"{HUGE_PID}\n")
    start = time.monotonic()
    FirstRun(tmp_path, server_env=tmp_path / "server.env").set_server_env("MODEL_FILE", "a.gguf")
    assert time.monotonic() - start < 5
    assert "MODEL_FILE=a.gguf" in (tmp_path / "server.env").read_text()
