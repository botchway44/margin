import pytest
from unittest.mock import MagicMock, PropertyMock
from chatstore.catchup_routes import post
from chatstore.catchup import CATCHUP_JOB_ID
from chatstore.schedule import JobError


def _make_scheduler(status="ok", approved=True, enabled=True, last_status="ok",
                    model_state=None, run_now_side_effect=None):
    """Build a mock Scheduler whose describe() will produce the requested state."""
    scheduler = MagicMock()
    scheduler.catchup.read.return_value = {
        "lastTry": {"status": last_status, "reason": "", "runId": "r1", "model": False},
        "runAt": "2024-01-01T00:00:00Z",
        "todosAdded": 0,
        "topics": [],
    }
    scheduler.catchup.mark_seen.return_value = True
    scheduler.is_approved.return_value = approved
    scheduler.running.return_value = []
    scheduler.model_state = model_state
    scheduler.run_now.side_effect = run_now_side_effect

    job = {"enabled": enabled, "schedule": "daily", "nextRun": "2024-01-02T00:00:00Z"}
    scheduler.book = {CATCHUP_JOB_ID: job}
    return scheduler


# --- normal case: trigger a run when status is "never" ---

def test_post_run_triggers_when_never():
    scheduler = _make_scheduler(last_status="ok")
    # override lastTry to None so describe() returns status "never"
    scheduler.catchup.read.return_value["lastTry"] = None

    status_code, body = post(scheduler, ["api", "catchup", "run"], {})

    assert status_code == 200
    scheduler.run_now.assert_called_once_with(CATCHUP_JOB_ID)
    assert body["status"] == "never"


# --- normal case: mark a topic as seen ---

def test_post_seen_marks_topic():
    scheduler = _make_scheduler()

    status_code, body = post(scheduler, ["api", "catchup", "seen"], {"id": "topic-42"})

    assert status_code == 200
    scheduler.catchup.mark_seen.assert_called_once_with("topic-42")


# --- edge case: run when already running returns 200 without calling run_now ---

def test_post_run_already_running():
    scheduler = _make_scheduler()
    scheduler.running.return_value = [CATCHUP_JOB_ID]

    status_code, body = post(scheduler, ["api", "catchup", "run"], {})

    assert status_code == 200
    scheduler.run_now.assert_not_called()
    assert body["status"] == "running"


# --- edge case: run when waiting for approval returns 409 ---

def test_post_run_waiting_returns_409():
    scheduler = _make_scheduler(approved=False)

    status_code, body = post(scheduler, ["api", "catchup", "run"], {})

    assert status_code == 409
    assert body["status"] == "waiting"
    scheduler.run_now.assert_not_called()


# --- bad input: scheduler is None ---

def test_post_scheduler_none_returns_404():
    status_code, body = post(None, ["api", "catchup", "run"], {})

    assert status_code == 404
    assert body == {"error": "Catch me up is not enabled"}


# --- bad input: unknown sub-path returns 404 ---

def test_post_unknown_subpath_returns_404():
    scheduler = _make_scheduler()

    status_code, body = post(scheduler, ["api", "catchup", "delete"], {})

    assert status_code == 404
    assert body == {"error": "not found"}
