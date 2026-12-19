import fcntl
import os
from pathlib import Path

import pytest

from chatstore.instance import AlreadyRunning, Lock, acquire_lock, boot_time


class TestAcquireLock:
    def test_normal_acquire_and_release(self, tmp_path: Path):
        folder = tmp_path / "data"
        lock = acquire_lock(folder)
        assert isinstance(lock, Lock)
        assert lock.path == folder / "store.lock"
        # The lock file should contain the current PID
        content = lock.path.read_text()
        assert content == str(os.getpid())
        lock.release()
        # After release, we can acquire again
        lock2 = acquire_lock(folder)
        assert isinstance(lock2, Lock)
        lock2.release()

    def test_creates_folder_if_missing(self, tmp_path: Path):
        folder = tmp_path / "deep" / "nested" / "data"
        assert not folder.exists()
        lock = acquire_lock(folder)
        assert folder.exists()
        assert (folder / "store.lock").exists()
        lock.release()

    def test_raises_already_running_when_held(self, tmp_path: Path):
        folder = tmp_path / "data"
        folder.mkdir(parents=True)
        lock_path = folder / "store.lock"
        # Simulate another process holding the lock
        handle = open(lock_path, "a+")
        handle.write("99999")
        handle.flush()
        fcntl.flock(handle.fileno(), fcntl.LOCK_EX | fcntl.LOCK_NB)
        try:
            with pytest.raises(AlreadyRunning) as exc_info:
                acquire_lock(folder)
            assert "99999" in str(exc_info.value)
            assert "already running" in str(exc_info.value)
        finally:
            handle.close()

    def test_raises_already_running_no_pid_in_file(self, tmp_path: Path):
        folder = tmp_path / "data"
        folder.mkdir(parents=True)
        lock_path = folder / "store.lock"
        handle = open(lock_path, "a+")
        # Lock held but no PID written
        fcntl.flock(handle.fileno(), fcntl.LOCK_EX | fcntl.LOCK_NB)
        try:
            with pytest.raises(AlreadyRunning) as exc_info:
                acquire_lock(folder)
            assert "process" not in str(exc_info.value)
            assert "already running" in str(exc_info.value)
        finally:
            handle.close()


class TestBootTime:
    def test_returns_float_or_none(self):
        result = boot_time()
        assert result is None or isinstance(result, float)
        if result is not None:
            assert result > 0
