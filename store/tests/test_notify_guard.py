"""A test store must never reach the person's screen, and the real notification is Margin's own and opens Margin on the item."""
import json
import subprocess
import sys
from pathlib import Path

from chatstore import notify_send
from chatstore.notify_guard import LOG_NAME, fallback_for, suppressed
from chatstore.updates import Updates, item_link
from repo_paths import SRC


def spy(monkeypatch, binary: Path | None = None):
    calls: list[list[str]] = []
    monkeypatch.setattr(subprocess, "run", lambda cmd, **kw: calls.append(cmd))
    monkeypatch.setattr(subprocess, "Popen", lambda cmd, **kw: calls.append(cmd))
    monkeypatch.setattr(sys, "platform", "darwin")
    monkeypatch.setattr(notify_send, "app_binary", lambda *a, **k: binary)
    return calls


def test_positive_control_a_live_home_with_no_switch_starts_margins_own_notifier_with_the_link(monkeypatch, tmp_path):
    app = tmp_path / "Margin"
    calls = spy(monkeypatch, app)
    fallback_for(Path.home() / ".margin-never-created", notify_send.send_notification, env={})("Ready for your review", "body", "margin://open?job=j-1&run=r-1")
    assert calls == [[str(app), "--notify-only", "--title", "Ready for your review", "--body", "body", "--link", "margin://open?job=j-1&run=r-1"]]


def test_with_no_margin_app_found_it_falls_back_to_osascript(monkeypatch):
    calls = spy(monkeypatch, None)
    fallback_for(Path.home() / ".margin-never-created", notify_send.send_notification, env={})("Ready", "body", "margin://open")
    assert calls and calls[0][0] == "osascript"


def test_the_switch_stops_everything_even_for_a_live_looking_home(monkeypatch, tmp_path):
    calls = spy(monkeypatch, tmp_path / "Margin")
    fallback_for(Path.home() / ".margin-never-created", notify_send.send_notification, env={"MARGIN_NO_NOTIFY": "1"})("Ready", "body", "margin://open")
    assert calls == []


def test_a_store_in_the_temp_folder_is_suppressed_without_any_switch(monkeypatch, tmp_path):
    calls = spy(monkeypatch, tmp_path / "Margin")
    assert suppressed(tmp_path, {})
    fallback_for(tmp_path, notify_send.send_notification, env={})("Ready for your review", "Draft a polite decline", "margin://open?task=t-1")
    assert calls == []
    entry = json.loads((tmp_path / LOG_NAME).read_text().splitlines()[0])
    assert entry["title"] == "Ready for your review" and entry["link"] == "margin://open?task=t-1"


def test_the_real_wiring_a_new_update_with_no_desktop_never_reaches_the_os_under_test(monkeypatch, tmp_path):
    calls = spy(monkeypatch, tmp_path / "Margin")
    monkeypatch.delenv("PYTEST_CURRENT_TEST", raising=False)
    inbox = Updates(tmp_path / "updates.json", fallback=fallback_for(tmp_path, notify_send.send_notification, env={}))
    inbox.add("j-1", "Job", "Ready for your review", "body")
    assert calls == []


def test_the_notification_of_an_update_carries_a_link_to_that_item(tmp_path):
    seen: list[tuple[str, str, str]] = []
    inbox = Updates(tmp_path / "u.json", fallback=lambda t, b, link: seen.append((t, b, link)))
    item = inbox.add("task", "Tasks", "Ready for your review: Draft a decline", "note", task="t-ab12")
    assert item["task"] == "t-ab12"
    assert seen == [("Ready for your review: Draft a decline", "note", f"margin://open?update={item['id']}&job=task&task=t-ab12")]
    job_item = inbox.add("j-1", "Mail", "3 messages", "b", run="1796754000000")
    assert item_link(job_item) == f"margin://open?update={job_item['id']}&job=j-1&run=1796754000000"


def test_a_link_never_carries_text_that_is_not_plain():
    assert item_link({"id": "u-aabbccdd", "job": "a b&c=d", "run": "../x"}) == "margin://open?update=u-aabbccdd"


def test_only_the_notifier_and_the_approval_dialog_may_run_osascript():
    src = SRC / "chatstore"
    users = sorted(p.name for p in src.glob("*.py") if "osascript" in p.read_text(encoding="utf-8").replace("MARGIN", ""))
    # fence_headless.py only NAMES the program, in DENIED_PROGRAMS, to refuse it inside the headless fence; it never runs it
    assert users == ["approval_confirm.py", "fence_headless.py", "notify_send.py"], users
    headless = (src / "fence_headless.py").read_text(encoding="utf-8")
    assert [ln for ln in headless.splitlines() if "osascript" in ln.replace("MARGIN", "") and "DENIED_PROGRAMS" not in ln and "shell_apple_events" not in ln] == []
