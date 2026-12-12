"""C-310: a job scheduled 'when idle' runs once a day when the model is idle, not at a fixed time."""

from __future__ import annotations

import threading

import pytest

from chatstore.cron import ScheduleError, canonical, next_run, parse_schedule
from chatstore.limits import IDLE_RETRY_SECONDS, IDLE_TRIGGER_SECONDS
from chatstore.model_gate import ModelGate
from chatstore.schedule import RunResult
from chatstore.small_lane import LaneBusy, SmallLane
from test_schedule import NOW, make, settle, yes

DAY = 86400


def test_parse_canonical_and_next_run_for_when_idle():
    for text in ("when idle", "When  Idle", "  WHEN idle "):
        spec = parse_schedule(text, NOW)
        assert spec.kind == "idle"
        assert spec.to_json() == {"kind": "idle"}
        assert canonical(text, spec) == "when idle"
        assert next_run(spec, NOW) == NOW
    for bad in ("when", "when idle now", "when busy", "idle"):
        with pytest.raises(ScheduleError):
            parse_schedule(bad, NOW)


def idle_job(tmp_path, runner=None, idle=True):
    sched, clock, calls, _ = make(tmp_path, runner)
    sched.idle = (lambda: idle) if idle is not None else None
    job = yes(sched, sched.create("learn", "p", "when idle")["id"])
    return sched, clock, calls, job


def test_due_but_not_idle_nothing_starts_and_nothing_is_missed(tmp_path):
    state = {"idle": False}
    sched, clock, calls, job = idle_job(tmp_path)
    sched.idle = lambda: state["idle"]
    clock.t += 3 * DAY  # three days old
    sched.tick()
    settle(sched)
    assert calls == [] and sched.book.runs(job["id"], 5) == []
    state["idle"] = True
    sched.tick()
    sched.tick()
    settle(sched)
    assert len(calls) == 1  # exactly one run for three missed days
    assert [r["status"] for r in sched.book.runs(job["id"], 5)] == ["ok"]


def test_next_run_is_the_retry_time_before_the_run_and_a_day_after_ok(tmp_path):
    seen = {}

    def runner(job, stop):
        seen["next"] = sched.book.get(job["id"])["nextRun"]
        return RunResult("ok", answer="x")

    sched, clock, calls, job = idle_job(tmp_path, runner)
    start = clock.t
    sched.tick()
    settle(sched)
    assert seen["next"] == start + IDLE_RETRY_SECONDS
    assert sched.book.get(job["id"])["nextRun"] == start + DAY


def test_busy_keeps_the_retry_time(tmp_path):
    sched, clock, calls, job = idle_job(tmp_path, lambda job, stop: RunResult("busy", error="chat model busy"))
    start = clock.t
    sched.tick()
    settle(sched)
    assert sched.book.get(job["id"])["nextRun"] == start + IDLE_RETRY_SECONDS
    clock.t = start + IDLE_RETRY_SECONDS + 1
    sched.tick()
    settle(sched)
    assert sched.book.get(job["id"])["runs"] == 2


def test_error_also_waits_a_day(tmp_path):
    sched, clock, calls, job = idle_job(tmp_path, lambda job, stop: RunResult("error", error="e"))
    start = clock.t
    sched.tick()
    settle(sched)
    assert sched.book.get(job["id"])["nextRun"] == start + DAY


def test_without_an_idle_function_it_never_runs(tmp_path):
    sched, clock, calls, job = idle_job(tmp_path, idle=None)
    clock.t += DAY
    sched.tick()
    settle(sched)
    assert calls == []


def test_unapproved_never_runs(tmp_path):
    sched, clock, calls, _ = make(tmp_path)
    sched.idle = lambda: True
    job = sched.create("learn", "p", "when idle")
    clock.t += DAY
    sched.tick()
    settle(sched)
    assert calls == [] and job["approved"] is False


def test_a_cron_job_behaves_as_before(tmp_path):
    sched, clock, calls, _ = make(tmp_path)
    sched.idle = lambda: False  # idleness is not asked of a cron job
    job = yes(sched, sched.create("j", "p", "every 1h")["id"])
    clock.t = job["nextRun"] + 1
    sched.tick()
    settle(sched)
    assert len(calls) == 1


def test_gate_quiet_for_and_listeners():
    clock = [100.0]
    gate = ModelGate("http://127.0.0.1:9", clock=lambda: clock[0])
    clock[0] = 150.0
    assert gate.quiet_for(50) and not gate.quiet_for(51)  # since the gate was made
    heard: list[int] = []
    gate.listeners.append(lambda: heard.append(1))
    gate.interactive()
    assert heard == [1]
    clock[0] = 200.0
    assert gate.quiet_for(50) and not gate.quiet_for(51)  # since the last interactive()
    assert IDLE_TRIGGER_SECONDS == 600


def test_cancel_background_cancels_only_a_background_hold_with_that_label():
    lane = SmallLane()
    with lane.background("learn") as hold:
        lane.cancel_background("other")
        assert not hold.cancel.is_set()
        lane.cancel_background("learn")
        assert hold.cancel.is_set()
    with lane.background() as unlabelled:
        lane.cancel_background("learn")
        assert not unlabelled.cancel.is_set()
    lane.cancel_background("learn")  # nothing held: fine

    entered = threading.Event()
    done = threading.Event()
    seen = {}

    def person():
        with lane.foreground() as hold:
            entered.set()
            lane.cancel_background("")  # a foreground holder is never cancelled, whatever the label
            seen["cancelled"] = hold.cancel.is_set()
            done.set()

    threading.Thread(target=person).start()
    assert done.wait(5) and seen["cancelled"] is False
    with pytest.raises(LaneBusy):
        with lane.background():
            with lane.background():
                pass
