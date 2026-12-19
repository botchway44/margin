"""C-314: which sender posts the banner. Margin's own app (its bundle id and icon) whenever one exists; osascript (Script Editor's icon) only when none."""
from __future__ import annotations

from pathlib import Path
from unittest.mock import patch

from chatstore.notify_send import app_binary, send_notification


def _app(root: Path) -> Path:
    binary = root / "Margin.app" / "Contents" / "MacOS" / "Margin"
    binary.parent.mkdir(parents=True)
    binary.write_text("#!/bin/sh\n")
    return binary


def test_margin_app_sends_and_osascript_does_not(tmp_path):
    binary = _app(tmp_path)
    with patch("chatstore.notify_send.sys.platform", "darwin"), patch.dict("os.environ", {"MARGIN_APP_BIN": str(binary)}):
        with patch("chatstore.notify_send.subprocess.Popen") as popen, patch("chatstore.notify_send.subprocess.run") as run:
            send_notification("T", "B", "margin://open?job=j-1")
    run.assert_not_called()
    cmd = popen.call_args[0][0]
    assert cmd[0] == str(binary) and "--notify-only" in cmd


def test_osascript_only_when_no_margin_app(tmp_path):
    with patch("chatstore.notify_send.sys.platform", "darwin"), patch.dict("os.environ", {"MARGIN_APP_BIN": str(tmp_path / "missing")}):
        with patch("chatstore.notify_send.subprocess.Popen") as popen, patch("chatstore.notify_send.subprocess.run") as run:
            send_notification("T", "B")
    popen.assert_not_called()
    assert run.call_args[0][0][0] == "osascript"


def test_installed_app_is_found_when_no_checkout_build(tmp_path):
    apps = tmp_path / "Applications"
    binary = _app(apps)
    with patch("chatstore.notify_send.REPO_ROOT", tmp_path / "no-checkout"), patch("chatstore.notify_send.SYSTEM_APPLICATIONS", apps):
        assert app_binary(env={}, home=tmp_path / "home") == binary
