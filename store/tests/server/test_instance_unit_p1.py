import fcntl
import pytest
from pathlib import Path
from chatstore.instance import AlreadyRunning, Lock, acquire_lock


def test_already_running_is_exception():
    """AlreadyRunning is a proper Exception subclass."""
    assert issubclass(AlreadyRunning, Exception)
    exc = AlreadyRunning("test message")
    assert str(exc) == "test message"


def test_lock_release_closes_handle(tmp_path):
    """Lock.release() closes the underlying file handle and sets _handle to None."""
    lock_path = tmp_path / "store.lock"
    handle = open(lock_path, "a+")
    fcntl.flock(handle.fileno(), fcntl.LOCK_EX | fcntl.LOCK_NB)
    handle.write("1234")
    handle.flush()

    lock = Lock(handle, lock_path)
    lock.release()

    # After release, the handle should be closed
    assert handle.closed
    assert lock._handle is None


def test_lock_release_idempotent(tmp_path):
    """Calling release() a second time does not raise (handle is already None)."""
    lock_path = tmp_path / "store.lock"
    handle = open(lock_path, "a+")
    fcntl.flock(handle.fileno(), fcntl.LOCK_EX | fcntl.LOCK_NB)

    lock = Lock(handle, lock_path)
    lock.release()
    # Second call should be safe — _handle is None, so the guard skips close
    lock.release()
    assert lock._handle is None


def test_lock_release_with_none_handle(tmp_path):
    """Lock constructed with handle=None can still be released without error."""
    lock_path = tmp_path / "store.lock"
    lock = Lock(None, lock_path)
    lock.release()
    assert lock._handle is None


def test_acquire_lock_raises_already_running(tmp_path):
    """When a lock is already held, acquire_lock raises AlreadyRunning."""
    folder = tmp_path / "data"
    folder.mkdir()
    lock_path = folder / "store.lock"

    # Hold the lock externally
    handle = open(lock_path, "a+")
    fcntl.flock(handle.fileno(), fcntl.LOCK_EX | fcntl.LOCK_NB)
    handle.write("9999")
    handle.flush()

    try:
        with pytest.raises(AlreadyRunning) as exc_info:
            acquire_lock(folder)
        assert "9999" in str(exc_info.value)
        assert "already running" in str(exc_info.value)
    finally:
        handle.close()


def test_acquire_lock_writes_pid(tmp_path):
    """After a successful acquire_lock, the lock file contains the current PID."""
    import os
    folder = tmp_path / "data"
    lock = acquire_lock(folder)
    try:
        content = (folder / "store.lock").read_text().strip()
        assert content == str(os.getpid())
    finally:
        lock.release()
