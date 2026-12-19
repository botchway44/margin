import pytest
from chatstore.catchup_routes import describe, get


class FakeBook:
    def __init__(self, jobs):
        self._jobs = jobs

    def get(self, job_id):
        return self._jobs.get(job_id)


class FakeCatchup:
    def __init__(self, data):
        self._data = data

    def read(self):
        return self._data


class FakeScheduler:
    def __init__(self, book, catchup, approved, running_jobs, model_state=None):
        self.book = book
        self.catchup = catchup
        self._approved = approved
        self._running = running_jobs
        self.model_state = model_state

    def ensure_system_jobs(self):
        pass

    def is_approved(self, job):
        return self._approved

    def running(self):
        return self._running


def _make_scheduler(
    approved=True,
    enabled=True,
    last=None,
    running_jobs=None,
    paused_by_failure=False,
    model_state=None,
    schedule="daily",
    next_run="2025-01-01T00:00:00",
    todos_added=0,
    topics=None,
    run_at="2025-01-01T00:00:00",
):
    from chatstore.catchup import CATCHUP_JOB_ID

    job = {
        "enabled": enabled,
        "schedule": schedule,
        "nextRun": next_run,
    }
    if paused_by_failure:
        job["pausedByFailure"] = True

    data = {
        "lastTry": last,
        "runAt": run_at,
        "todosAdded": todos_added,
        "topics": topics if topics is not None else [],
    }

    book = FakeBook({CATCHUP_JOB_ID: job})
    catchup = FakeCatchup(data)
    return FakeScheduler(book, catchup, approved, running_jobs or [], model_state)


def test_describe_normal_ok():
    last = {"status": "ok", "reason": "", "runId": "run-1", "model": False}
    scheduler = _make_scheduler(last=last, todos_added=3, topics=["topic-a"])
    result = describe(scheduler)
    assert result["status"] == "ok"
    assert result["reason"] == ""
    assert result["retry"] is False
    assert result["runId"] == "run-1"
    assert result["todosAdded"] == 3
    assert result["topics"] == ["topic-a"]
    assert result["approved"] is True
    assert result["enabled"] is True
    assert result["nextRun"] == "2025-01-01T00:00:00"


def test_describe_waiting_when_not_approved():
    scheduler = _make_scheduler(approved=False)
    result = describe(scheduler)
    assert result["status"] == "waiting"
    assert result["reason"] == ""
    assert result["nextRun"] is None


def test_describe_failed_with_model_recovery():
    last = {"status": "error", "reason": "model down", "runId": "run-2", "model": True}
    scheduler = _make_scheduler(last=last, model_state=lambda: "ok")
    result = describe(scheduler)
    assert result["status"] == "failed"
    assert result["retry"] is True
    assert "back" in result["reason"]


def test_get_returns_200_with_valid_parts():
    last = {"status": "ok", "reason": "", "runId": "run-3", "model": False}
    scheduler = _make_scheduler(last=last)
    status, body = get(scheduler, ["api", "catchup"])
    assert status == 200
    assert body["status"] == "ok"


def test_get_returns_404_when_scheduler_is_none():
    status, body = get(None, ["api", "catchup"])
    assert status == 404
    assert "error" in body


def test_get_returns_404_for_wrong_parts():
    scheduler = _make_scheduler()
    status, body = get(scheduler, ["api", "other"])
    assert status == 404
    assert "error" in body
