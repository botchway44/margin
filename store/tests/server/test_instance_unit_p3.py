import json
import os
import time
from pathlib import Path

import pytest

from chatstore.instance import Instance, read_events


def test_read_events_normal_and_bad_lines(tmp_path: Path) -> None:
    """read_events returns valid events and skips malformed lines."""
    watcher = tmp_path / "watcher"
    watcher.mkdir()
    events_file = watcher / "events.jsonl"
    good1 = {"t": 1000.0, "pid": 1, "build": "1.0", "reason": "first", "previousExit": None}
    good2 = {"t": 1001.0, "pid": 2, "build": "1.0", "reason": "clean-restart", "previousExit": "clean"}
    events_file.write_text(
        json.dumps(good1) + "\n"
        + "NOT JSON\n"
        + json.dumps(good2) + "\n"
        + '{"no_t_key": true}\n',
        encoding="utf-8",
    )
    result = read_events(tmp_path)
    assert len(result) == 2
    assert result[0] == good1
    assert result[1] == good2


def test_read_events_missing_file(tmp_path: Path) -> None:
    """read_events returns an empty list when the events file does not exist."""
    result = read_events(tmp_path)
    assert result == []


def test_record_start_first(tmp_path: Path) -> None:
    """First start records reason 'first' and previousExit None."""
    inst = Instance(tmp_path, build="2.0", clock=lambda: 5000.0, pid=42)
    event = inst.record_start()
    assert event["reason"] == "first"
    assert event["previousExit"] is None
    assert event["pid"] == 42
    assert event["build"] == "2.0"
    assert event["t"] == 5000.0
    # Verify the event was written to disk
    events = read_events(tmp_path)
    assert len(events) == 1
    assert events[0] == event


def test_record_start_clean_restart(tmp_path: Path) -> None:
    """After a clean exit, the next start records reason 'clean-restart'."""
    inst1 = Instance(tmp_path, build="1.0", clock=lambda: 1000.0, pid=10)
    inst1.record_start()
    inst1.mark_clean_exit()

    inst2 = Instance(tmp_path, build="1.0", clock=lambda: 2000.0, pid=20)
    event = inst2.record_start()
    assert event["reason"] == "clean-restart"
    assert event["previousExit"] == "clean"


def test_record_start_restarted_after_crash(tmp_path: Path) -> None:
    """Without a clean-exit marker, the next start records 'restarted-after-crash'."""
    inst1 = Instance(tmp_path, build="1.0", clock=lambda: 1000.0, pid=10)
    inst1.record_start()
    # No mark_clean_exit — simulates a crash

    inst2 = Instance(tmp_path, build="1.0", clock=lambda: 2000.0, pid=20)
    event = inst2.record_start()
    assert event["reason"] == "restarted-after-crash"
    assert event["previousExit"] == "crash"


def test_summary(tmp_path: Path) -> None:
    """summary returns lastStart, restartCount, and events newest-first."""
    inst1 = Instance(tmp_path, build="1.0", clock=lambda: 1000.0, pid=10)
    inst1.record_start()
    inst1.mark_clean_exit()

    inst2 = Instance(tmp_path, build="1.0", clock=lambda: 2000.0, pid=20)
    inst2.record_start()

    inst3 = Instance(tmp_path, build="1.0", clock=lambda: 3000.0, pid=30)
    summary = inst3.summary()
    assert summary["lastStart"] is not None
    assert summary["lastStart"]["pid"] == 20
    # inst1 was "first", inst2 was "clean-restart" → 1 restart
    assert summary["restartCount"] == 1
    assert len(summary["events"]) == 2
    # Newest first
    assert summary["events"][0]["pid"] == 20
    assert summary["events"][1]["pid"] == 10
