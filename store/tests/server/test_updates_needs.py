"""Tests for the needs-you plan slice N2: handle(), needs(), and trim safety in _write()."""

import json
import os
import stat
from pathlib import Path
from unittest import mock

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


def test_mark_everything_keeps_later_until_and_hides_it(tmp_path: Path) -> None:
    clock = FakeClock()
    u = Updates(tmp_path / "updates.json", clock=clock)
    item = u.add("j1", "Job", "Urgent", "Body", urgent=True)
    later_time = clock.now + 3600
    u.handle(item["id"], "later", until=later_time)
    u.mark(everything=True, read=True)
    assert u.needs()["total"] == 0  # still on Later
    items = u.list()["items"]
    assert items[0]["laterUntil"] == later_time and items[0]["read"] is True
    clock.advance(3601)
    assert u.needs()["total"] == 1  # read is not handled: it comes back


def test_mark_everything_keeps_urgent_open(tmp_path: Path) -> None:
    u = Updates(tmp_path / "updates.json", clock=FakeClock())
    item = u.add("j1", "Job", "Urgent", "Body", urgent=True)
    u.mark(everything=True, read=True)
    result = u.needs()
    assert result["total"] == 1 and result["items"][0]["id"] == item["id"]
    assert result["items"][0]["read"] is True


def test_clear_keeps_handled_and_later_fields(tmp_path: Path) -> None:
    clock = FakeClock()
    u = Updates(tmp_path / "updates.json", clock=clock)
    a = u.add("j1", "Job", "A", "Body", urgent=True)
    b = u.add("j1", "Job", "B", "Body", urgent=True)
    c = u.add("j1", "Job", "C", "Body", urgent=True)
    u.handle(a["id"], "done")
    u.handle(b["id"], "later", until=clock.now + 3600)
    assert u.clear(ids=[c["id"]]) == 1
    by_id = {i["id"]: i for i in u.list()["items"]}
    assert by_id[a["id"]]["handled"] == "done" and "handledAt" in by_id[a["id"]]
    assert by_id[b["id"]]["laterUntil"] == clock.now + 3600


def test_overflow_keeps_newest_normals_and_oldest_first_order(tmp_path: Path) -> None:
    clock = FakeClock()
    u = Updates(tmp_path / "updates.json", clock=clock)
    for i in range(205):
        u.add("j1", "Job", f"Normal {i}", "Body")
        clock.advance(1)
    titles = [i["title"] for i in json.loads((tmp_path / "updates.json").read_text())]
    assert len(titles) == 200
    assert titles[-1] == "Normal 204"
    assert "Normal 0" not in titles and "Normal 4" not in titles and titles[0] == "Normal 5"
    assert titles == [f"Normal {n}" for n in range(5, 205)]


def test_urgent_on_later_survives_overflow(tmp_path: Path) -> None:
    clock = FakeClock()
    u = Updates(tmp_path / "updates.json", clock=clock)
    item = u.add("j1", "Job", "Urgent", "Body", urgent=True)
    u.handle(item["id"], "later", until=clock.now + 3600)
    for i in range(205):
        clock.advance(1)
        u.add("j1", "Job", f"Normal {i}", "Body")
    assert item["id"] in {i["id"] for i in u.list(limit=300)["items"]}


@pytest.mark.parametrize("how,until", [("snooze", None), ("later", None), ("later", float("nan")), ("later", float("inf")),
                                       ("later", 999.0), ("later", 1000.0 + 8 * 86400), ("done", 2000.0)])
def test_handle_refuses_bad_answers_and_writes_nothing(tmp_path: Path, how: str, until: float | None) -> None:
    file = tmp_path / "updates.json"
    u = Updates(file, clock=FakeClock())
    item = u.add("j1", "Job", "Urgent", "Body", urgent=True)
    before = file.read_text()
    with pytest.raises(ValueError):
        u.handle(item["id"], how, until=until)
    assert file.read_text() == before
    assert "handled" not in u.list()["items"][0] and "laterUntil" not in u.list()["items"][0]


def test_handle_refusal_message_is_plain(tmp_path: Path) -> None:
    u = Updates(tmp_path / "updates.json", clock=FakeClock())
    item = u.add("j1", "Job", "Urgent", "Body", urgent=True)
    with pytest.raises(ValueError, match="Later needs a time in the next 7 days."):
        u.handle(item["id"], "later", until=None)


def test_handle_returns_none_when_write_trimmed_item_away(tmp_path: Path) -> None:
    """A non-urgent item that is answered can be the one the size limit drops; then there is no item to return."""
    clock = FakeClock()
    u = Updates(tmp_path / "updates.json", clock=clock)
    old = u.add("j1", "Job", "Old", "Body")
    for i in range(205):
        clock.advance(1)
        u.add("j1", "Job", f"Normal {i}", "Body")
    assert old["id"] not in {i["id"] for i in u.list(limit=300)["items"]}
    assert u.handle(old["id"], "done") is None


def test_write_failure_leaves_no_temp_file_and_old_data(tmp_path: Path) -> None:
    file = tmp_path / "updates.json"
    u = Updates(file, clock=FakeClock())
    u.add("j1", "Job", "First", "Body")
    before = file.read_text()
    with mock.patch("chatstore.updates.os.fsync", side_effect=OSError("disk full")):
        with pytest.raises(OSError):
            u.add("j1", "Job", "Second", "Body")
    assert file.read_text() == before
    assert [p.name for p in tmp_path.iterdir()] == ["updates.json"]


def test_temp_file_is_private_before_replace(tmp_path: Path) -> None:
    file = tmp_path / "updates.json"
    u = Updates(file, clock=FakeClock())
    modes: list[int] = []
    real = os.replace

    def spy(src: str | Path, dst: str | Path) -> None:
        modes.append(os.stat(src).st_mode & 0o777)
        real(src, dst)

    with mock.patch("chatstore.updates.os.replace", side_effect=spy):
        u.add("j1", "Job", "Task", "Body")
    assert modes == [0o600]


def test_temp_file_is_private_while_being_written(tmp_path: Path) -> None:
    file = tmp_path / "updates.json"
    u = Updates(file, clock=FakeClock())
    seen: list[int] = []
    real = os.fsync

    def spy(fd: int) -> None:
        info = os.fstat(fd)
        if stat.S_ISREG(info.st_mode):  # the folder sync is not the temp file
            seen.append(info.st_mode & 0o777)
        real(fd)

    with mock.patch("chatstore.updates.os.fsync", side_effect=spy):
        u.add("j1", "Job", "Task", "Body")
    assert seen and all(m == 0o600 for m in seen)
