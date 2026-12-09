"""GET /api/catchup, POST /api/catchup/run and /api/catchup/seen: what Home reads and does for 'Catch me up' (catchup.py).

The state is worked out live from the built-in job, so Home never shows a stale "ok": waiting (the person has not approved it), paused,
running, never (approved, not run yet), ok, or failed (with a plain reason and the run to open).
"""

from __future__ import annotations

from .catchup import CATCHUP_JOB_ID, CATCHUP_VERSION, FAILING_REASON, plain_reason
from .schedule import JobError, Scheduler


def describe(scheduler: Scheduler) -> dict:
    scheduler.ensure_system_jobs()
    job = scheduler.book.get(CATCHUP_JOB_ID)
    data = scheduler.catchup.read()
    approved = scheduler.is_approved(job)
    last = data["lastTry"]
    if scheduler.running().count(CATCHUP_JOB_ID):
        status, reason = "running", ""
    elif not approved:
        status, reason = "waiting", ""
    elif not job["enabled"]:
        status, reason = "paused", "Paused after it failed several times." if job.get("pausedByFailure") else "Paused."
    elif last is None:
        status, reason = "never", ""
    elif last["status"] == "ok":
        status, reason = "ok", ""
    else:
        status, reason = "failed", last["reason"] or plain_reason("error", "")
    retry = False
    if status == "failed" and last is not None and last.get("model") is True and scheduler.model_state is not None:
        # a reason about the model must not outlive the cause (C-121): say what it is NOW, and offer "Try again" once it answers
        now = scheduler.model_state()
        if now == "ok":
            reason, retry = "The chat model is back. Try again.", True
        elif now == "failing":
            reason = FAILING_REASON
        elif now == "down":
            reason = "The chat model is not running."
    return {"version": CATCHUP_VERSION, "status": status, "reason": reason, "retry": retry, "runAt": data["runAt"], "runId": last["runId"] if last else None,
            "todosAdded": data["todosAdded"], "topics": data["topics"], "jobId": CATCHUP_JOB_ID, "approved": approved, "enabled": job["enabled"],
            "schedule": job["schedule"], "nextRun": job.get("nextRun") if approved and job["enabled"] else None}


def get(scheduler: Scheduler | None, parts: list[str]) -> tuple[int, dict]:
    if scheduler is None or parts != ["api", "catchup"]:
        return 404, {"error": "Catch me up is not enabled"}
    return 200, describe(scheduler)


def post(scheduler: Scheduler | None, parts: list[str], body: dict) -> tuple[int, dict]:
    if scheduler is None or len(parts) != 3:
        return 404, {"error": "Catch me up is not enabled"}
    if parts[2] == "seen":
        topic = body.get("id")
        if not isinstance(topic, str) or not scheduler.catchup.mark_seen(topic):
            return 404, {"error": "that topic is gone"}
        return 200, describe(scheduler)
    if parts[2] != "run":
        return 404, {"error": "not found"}
    state = describe(scheduler)
    if state["status"] == "waiting":
        return 409, {"error": "Catch me up is waiting for your OK: approve it first.", "status": "waiting"}
    if state["status"] != "running":
        try:
            scheduler.run_now(CATCHUP_JOB_ID)
        except JobError as error:
            return 409, {"error": str(error).capitalize() if str(error) else "It could not start.", "status": state["status"]}
    return 200, describe(scheduler)
