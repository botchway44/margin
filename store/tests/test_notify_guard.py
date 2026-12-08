"""A test store must never reach the person's screen: the fallback notification is a recorder unless it is truly the live store."""
import json
import subprocess
import sys
from pathlib import Path

from chatstore import server
from chatstore.notify_guard import LOG_NAME, fallback_for, suppressed
from chatstore.updates import Updates


def spy(monkeypatch):
    calls: list[list[str]] = []
    monkeypatch.setattr(subprocess, "run", lambda cmd, **kw: calls.append(cmd))
    monkeypatch.setattr(sys, "platform", "darwin")
    return calls


def test_positive_control_a_live_home_with_no_switch_does_reach_osascript(monkeypatch):
    calls = spy(monkeypatch)
    fallback_for(Path.home() / ".margin-never-created", server.mac_notification, env={})("Ready", "body")
    assert calls and calls[0][0] == "osascript"


def test_the_switch_stops_it_even_for_a_live_looking_home(monkeypatch, tmp_path):
    calls = spy(monkeypatch)
    fallback_for(Path.home() / ".margin-never-created", server.mac_notification, env={"MARGIN_NO_NOTIFY": "1"})("Ready", "body")
    assert calls == []


def test_a_store_in_the_temp_folder_is_suppressed_without_any_switch(monkeypatch, tmp_path):
    calls = spy(monkeypatch)
    assert suppressed(tmp_path, {})
    fallback_for(tmp_path, server.mac_notification, env={})("Ready for your review", "Draft a polite decline")
    assert calls == []
    assert json.loads((tmp_path / LOG_NAME).read_text().splitlines()[0])["title"] == "Ready for your review"


def test_the_real_wiring_a_new_update_with_no_desktop_never_calls_osascript(monkeypatch, tmp_path):
    calls = spy(monkeypatch)
    monkeypatch.delenv("PYTEST_CURRENT_TEST", raising=False)
    inbox = Updates(tmp_path / "updates.json", fallback=fallback_for(tmp_path, server.mac_notification, env={}))
    inbox.add("j-1", "Job", "Ready for your review", "body")
    assert calls == []
