"""GET /api/memory/learned, POST /api/memory/learned-undo and /api/memory/learned-answer: what the scheduled consolidation (me_consolidate.py) changed in me/notes.md,
and what the person does about it. The pages (Memory "Learned from your chats" and the built-in job's page under Scheduled) read the same answer and use the same two actions.

GET answer: {job: {id, state, approved, enabled, nextRun, lastRun, lastStatus}, runs: [the newest records, newest first], pending: [{run, proposal}], file: {exists, chars}}.
Each function returns (status, body): 404 for something that is not there, 400 for a bad request, 409 when Undo would lose a later edit.
"""

from __future__ import annotations

import json

from .chatdirs import ChatDirs
from .me_changes import Changes, describe
from .me_job import CONSOLIDATE_JOB_ID
from .memory_files import BadRequest, Conflict, NotFound
from .schedule import JobError, Scheduler

SHOWN_RUNS = 10
MAX_BODY = 4_000


def _job(scheduler: Scheduler | None) -> dict | None:
    if scheduler is None:
        return None
    try:
        scheduler.ensure_system_jobs()
        job = scheduler.book.get(CONSOLIDATE_JOB_ID)
    except JobError:
        return None
    approved = scheduler.is_approved(job)
    running = CONSOLIDATE_JOB_ID in scheduler.running()
    state = "running" if running else "waiting" if not approved else "paused" if not job["enabled"] else "ready"
    return {"id": CONSOLIDATE_JOB_ID, "state": state, "approved": approved, "enabled": bool(job["enabled"]), "schedule": job["schedule"],
            "nextRun": job.get("nextRun") if approved and job["enabled"] else None, "lastRun": job.get("lastRun"), "lastStatus": job.get("lastStatus"),
            "lastAnswer": job.get("lastAnswer") or ""}


def get(dirs: ChatDirs | None, scheduler: Scheduler | None) -> tuple[int, dict]:
    if dirs is None:
        return 404, {"error": "the Memory page is not enabled"}
    changes = Changes(dirs)
    runs = changes.runs()
    try:
        text, exists = changes.read_target()
    except BadRequest:
        text, exists = "", True
    pending = [{"run": run, "proposal": proposal} for run, proposal in changes.pending()]
    return 200, {"job": _job(scheduler), "runs": [describe(r) for r in runs[:SHOWN_RUNS]], "pending": pending, "file": {"exists": exists, "chars": len(text)}}


def post(dirs: ChatDirs | None, action: str, raw: bytes) -> tuple[int, dict]:
    if dirs is None:
        return 404, {"error": "the Memory page is not enabled"}
    try:
        body = json.loads(raw or b"{}")
    except (ValueError, UnicodeDecodeError):
        return 400, {"error": "the request was not readable"}
    if not isinstance(body, dict):
        return 400, {"error": "the request was not readable"}
    changes = Changes(dirs)
    try:
        if action == "undo":
            return 200, describe(changes.undo(body.get("run")))
        if action == "answer":
            return 200, describe(changes.resolve(body.get("run"), body.get("proposal"), body.get("answer")))
    except NotFound as error:
        return 404, {"error": str(error)}
    except Conflict as error:
        return 409, {"error": str(error)}
    except BadRequest as error:
        return 400, {"error": str(error)}
    except OSError:
        return 500, {"error": "the file could not be changed"}
    return 404, {"error": "no such action"}
