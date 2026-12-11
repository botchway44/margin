"""C-63: the watcher routes moved from server.py to watcher_routes.py. These pin the two answers no other test read: the body of an install, and the log folder in the status."""

from __future__ import annotations

from pathlib import Path

from test_watcher import FakeLaunchctl, call, serve


def test_install_answers_installed_true(tmp_path: Path) -> None:
    server, base = serve(tmp_path, FakeLaunchctl())
    try:
        assert call(f"{base}/api/watcher/install", {}) == (200, {"installed": True})
    finally:
        server.shutdown()


def test_the_status_names_the_log_folder(tmp_path: Path) -> None:
    server, base = serve(tmp_path, FakeLaunchctl())
    try:
        _, body = call(f"{base}/api/watcher")
        assert isinstance(body["logs"], str) and body["logs"]
    finally:
        server.shutdown()
