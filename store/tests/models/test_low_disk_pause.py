"""Test that LowDisk results in paused state, not failed state."""

from __future__ import annotations

import threading
from pathlib import Path

import pytest

from chatstore import model_catalog
from chatstore.downloads import LowDisk
from chatstore.downloads_api import DownloadManager

SMALL = model_catalog.entry("small")
assert SMALL is not None
TOTAL = SMALL.bytes
SMALL_FILE = SMALL.file


class FakeLowDisk:
    """A fetch that raises LowDisk to simulate disk space running low."""

    def __init__(self) -> None:
        self.calls = 0
        self.dest: Path | None = None

    def __call__(self, url: str, dest: Path, expected_bytes: int, expected_sha256: str, progress=None,
                 stop: threading.Event | None = None, free_bytes=None) -> Path:
        self.calls += 1
        self.dest = dest
        part = dest.with_name(dest.name + ".part")
        part.write_bytes(b"x" * 10)
        if progress:
            progress(1000, expected_bytes)
        # Simulate disk running low mid-download
        raise LowDisk(part)


def test_low_disk_results_in_paused_state(tmp_path: Path) -> None:
    """LowDisk should set the state to 'paused' with the user-facing message, not 'failed'."""
    fake = FakeLowDisk()
    manager = DownloadManager(tmp_path / "models", fake, free_bytes=lambda: 10**13)
    
    manager.start("small")
    manager.wait(2)
    
    status = manager.status()
    assert status["state"] == "paused", f"Expected 'paused' but got '{status['state']}'"
    assert "almost out of space" in status["message"], f"Expected space-related message but got: {status['message']}"
    
    # Verify the .part file is kept
    part = tmp_path / "models" / (SMALL_FILE + ".part")
    assert part.exists(), "The .part file should be kept when disk space runs low"


def test_low_disk_can_resume_after_space_freed(tmp_path: Path) -> None:
    """After LowDisk pauses the download, it should be resumable."""
    fake = FakeLowDisk()
    manager = DownloadManager(tmp_path / "models", fake, free_bytes=lambda: 10**13)
    
    manager.start("small")
    manager.wait(2)
    
    status = manager.status()
    assert status["state"] == "paused"
    
    # Now simulate the user freeing space and resuming
    # We need a fake that completes successfully this time
    class FakeSuccess:
        def __init__(self) -> None:
            self.calls = 0
            self.dest: Path | None = None

        def __call__(self, url: str, dest: Path, expected_bytes: int, expected_sha256: str, progress=None,
                     stop: threading.Event | None = None, free_bytes=None) -> Path:
            self.calls += 1
            self.dest = dest
            part = dest.with_name(dest.name + ".part")
            part.unlink(missing_ok=True)
            dest.write_bytes(b"model")
            return dest

    fake2 = FakeSuccess()
    manager._fetch = fake2
    manager.resume()
    manager.wait(2)
    
    status = manager.status()
    assert status["state"] == "done", f"Expected 'done' after resume but got '{status['state']}'"
