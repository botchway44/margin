"""Tests for the needs-you plan slice N2: handle(), needs(), and trim safety in _write()."""

import json
import os
import time
from pathlib import Path

import pytest

from chatstore.updates import Updates


class FakeClock:
    """A clock that can be advanced manually."""

    def __init__(self, start: float = 1000.0):
        self.now = start

    def __call__(self) -> float:
        return self.now

    def advance(self, seconds: float) -> None:
        self.now += seconds


def test_needs_returns_urgent_item(tmp_path: Path) -> None:
    clock = FakeClock()
    u = Updates(tmp_path / "updates.json", clock=clock)
    item = u.add("j1", "Job", "Urgent task", "Body", urgent=True)
    result = u.needs()
    assert result["total"] == 1
    assert len(result["items"]) == 1
    assert result["items"][0]["id"] == item["id"]


def test_needs_excludes_non_urgent(tmp_path: Path) -> None:
    clock = FakeClock()
    u = Updates(tmp_path / "updates.json", clock=clock)
    u.add("j1", "Job", "Normal task", "Body", urgent=False)
    result = u.needs()
    assert result["total"] == 0
    assert result["items"] == []


def test_handle_done_removes_from_needs(tmp_path: Path) -> None:
    clock = FakeClock()
    u = Updates(tmp_path / "updates.json", clock=clock)
    item = u.add("j1", "Job", "Urgent", "Body", urgent=True)
    assert u.needs()["total"] == 1
    result = u.handle(item["id"], "done")
    assert result is not None
    assert result["handled"] == "done"
    assert result["read"] is True
    assert "handledAt" in result
    assert u.needs()["total"] == 0


def test_handle_opened_removes_from_needs(tmp_path: Path) -> None:
    clock = FakeClock()
    u = Updates(tmp_path / "updates.json", clock=clock)
    item = u.add("j1", "Job", "Urgent", "Body", urgent=True)
    assert u.needs()["total"] == 1
    result = u.handle(item["id"], "opened")
    assert result is not None
    assert result["handled"] == "opened"
    assert result["read"] is True
    assert "handledAt" in result
    assert u.needs()["total"] == 0


def test_handle_later_hides_until_time_passes(tmp_path: Path) -> None:
    clock = FakeClock()
    u = Updates(tmp_path / "updates.json", clock=clock)
    item = u.add("j1", "Job", "Urgent", "Body", urgent=True)
    assert u.needs()["total"] == 1
    later_time = clock.now + 3600
    result = u.handle(item["id"], "later", until=later_time)
    assert result is not None
    assert result["laterUntil"] == later_time
    assert u.needs()["total"] == 0
    clock.advance(3601)
    assert u.needs()["total"] == 1


def test_handle_unknown_id_returns_none(tmp_path: Path) -> None:
    clock = FakeClock()
    u = Updates(tmp_path / "updates.json", clock=clock)
    result = u.handle("u-deadbeef", "done")
    assert result is None


def test_state_survives_restart(tmp_path: Path) -> None:
    clock = FakeClock()
    file = tmp_path / "updates.json"
    u1 = Updates(file, clock=clock)
    item = u1.add("j1", "Job", "Urgent", "Body", urgent=True)
    u1.handle(item["id"], "done")
    u2 = Updates(file, clock=clock)
    assert u2.needs()["total"] == 0
    items = u2.list()["items"]
    assert len(items) == 1
    assert items[0]["handled"] == "done"


def test_file_mode_and_no_tmp_left(tmp_path: Path) -> None:
    clock = FakeClock()
    file = tmp_path / "updates.json"
    u = Updates(file, clock=clock)
    u.add("j1", "Job", "Task", "Body")
    assert file.exists()
    mode = os.stat(file).st_mode & 0o777
    assert mode == 0o600
    tmp_file = file.with_suffix(".tmp")
    assert not tmp_file.exists()


def test_needs_limit_returns_newest(tmp_path: Path) -> None:
    clock = FakeClock()
    u = Updates(tmp_path / "updates.json", clock=clock)
    for i in range(5):
        u.add("j1", "Job", f"Urgent {i}", "Body", urgent=True)
        clock.advance(1)
    result = u.needs(limit=3)
    assert result["total"] == 5
    assert len(result["items"]) == 3
    # newest first
    assert result["items"][0]["title"] == "Urgent 4"
    assert result["items"][1]["title"] == "Urgent 3"
    assert result["items"][2]["title"] == "Urgent 2"


def test_trim_keeps_open_urgent_items(tmp_path: Path) -> None:
    clock = FakeClock()
    u = Updates(tmp_path / "updates.json", clock=clock)
    # Add 3 urgent items first (they will be oldest)
    urgent_ids = []
    for i in range(3):
        item = u.add("j1", "Job", f"Urgent {i}", "Body", urgent=True)
        urgent_ids.append(item["id"])
        clock.advance(1)
    # Add 205 non-urgent items
    for i in range(205):
        u.add("j1", "Job", f"Normal {i}", "Body", urgent=False)
        clock.advance(1)
    # All 3 urgent items should still be in the file
    result = u.needs(limit=10)
    assert result["total"] == 3
    urgent_titles = {item["title"] for item in result["items"]}
    assert urgent_titles == {"Urgent 0", "Urgent 1", "Urgent 2"}


def test_compatibility_old_items_without_handled_fields(tmp_path: Path) -> None:
    clock = FakeClock()
    file = tmp_path / "updates.json"
    # Write a file with items that have no handled/laterUntil keys
    old_items = [
        {"id": "u-11111111", "time": 1000.0, "job": "j1", "jobName": "Job", "run": "", "kind": "report",
         "task": "", "urgent": True, "title": "Old urgent", "body": "Body", "read": False, "notified": False},
        {"id": "u-22222222", "time": 1001.0, "job": "j1", "jobName": "Job", "run": "", "kind": "report",
         "task": "", "urgent": False, "title": "Old normal", "body": "Body", "read": False, "notified": False},
    ]
    file.parent.mkdir(parents=True, exist_ok=True)
    file.write_text(json.dumps(old_items, indent=1), encoding="utf-8")
    u = Updates(file, clock=clock)
    result = u.needs()
    assert result["total"] == 1
    assert result["items"][0]["id"] == "u-11111111"


def test_mark_everything_keeps_urgent_open_and_later_until(tmp_path: Path) -> None:
    clock = FakeClock()
    u = Updates(tmp_path / "updates.json", clock=clock)
    item = u.add("j1", "Job", "Urgent", "Body", urgent=True)
    later_time = clock.now + 3600
    u.handle(item["id"], "later", until=later_time)
    # Mark everything as read
    u.mark(everything=True, read=True)
    # The item should still be open (read is not handled)
    result = u.needs()
    assert result["total"] == 0  # laterUntil is in the future
    # Check the item still has laterUntil
    items = u.list()["items"]
    assert len(items) == 1
    assert items[0]["laterUntil"] == later_time
    assert items[0]["read"] is True
