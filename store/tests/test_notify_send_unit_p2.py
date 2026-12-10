from __future__ import annotations

import subprocess
from unittest.mock import patch

import pytest

from chatstore.notify_send import osascript_notification, send_notification


def test_osascript_notification_normal():
    """Normal case: osascript is called with title and body as separate args."""
    with patch("chatstore.notify_send.subprocess.run") as mock_run:
        osascript_notification("Hello", "World")
        mock_run.assert_called_once()
        args = mock_run.call_args[0][0]
        assert args[0] == "osascript"
        assert args[1] == "-e"
        assert args[3] == "Hello"
        assert args[4] == "World"


def test_osascript_notification_empty_body():
    """Edge case: empty body is replaced with '(no report)'."""
    with patch("chatstore.notify_send.subprocess.run") as mock_run:
        osascript_notification("Title", "")
        args = mock_run.call_args[0][0]
        assert args[4] == "(no report)"


def test_osascript_notification_truncation():
    """Edge case: title is truncated to 100 chars, body to 200 chars."""
    long_title = "A" * 150
    long_body = "B" * 300
    with patch("chatstore.notify_send.subprocess.run") as mock_run:
        osascript_notification(long_title, long_body)
        args = mock_run.call_args[0][0]
        assert args[3] == "A" * 100
        assert args[4] == "B" * 200


def test_send_notification_non_darwin(tmp_path):
    """Bad input / edge case: on non-darwin platform, send_notification returns immediately."""
    with patch("chatstore.notify_send.sys.platform", "linux"):
        with patch("chatstore.notify_send.subprocess.Popen") as mock_popen:
            with patch("chatstore.notify_send.subprocess.run") as mock_run:
                send_notification("Title", "Body", "http://example.com")
                mock_popen.assert_not_called()
                mock_run.assert_not_called()


def test_send_notification_darwin_no_binary(tmp_path):
    """On darwin with no app binary found, falls back to osascript_notification."""
    with patch("chatstore.notify_send.sys.platform", "darwin"):
        with patch("chatstore.notify_send.app_binary", return_value=None):
            with patch("chatstore.notify_send.osascript_notification") as mock_osascript:
                send_notification("Title", "Body", "http://example.com")
                mock_osascript.assert_called_once_with("Title", "Body")


def test_send_notification_darwin_with_binary(tmp_path):
    """On darwin with a binary found, Popen is called with helper_command args."""
    fake_binary = tmp_path / "Margin"
    fake_binary.touch()
    with patch("chatstore.notify_send.sys.platform", "darwin"):
        with patch("chatstore.notify_send.app_binary", return_value=fake_binary):
            with patch("chatstore.notify_send.subprocess.Popen") as mock_popen:
                send_notification("Title", "Body", "http://example.com")
                mock_popen.assert_called_once()
                cmd = mock_popen.call_args[0][0]
                assert str(fake_binary) == cmd[0]
                assert "--notify-only" in cmd
                assert "Title" in cmd
                assert "Body" in cmd
                assert "http://example.com" in cmd
