"""GET /api/memory/learned, POST /api/memory/learned-undo and /api/memory/learned-answer: what the scheduled consolidation (me_consolidate.py) changed in me/notes.md,
and what the person does about it. The pages (Memory "Learned from your chats" and the built-in job's page under Scheduled) read the same answer and use the same two actions.

GET answer: {job: {id, state, approved, enabled, nextRun, lastRun, lastStatus}, runs: [the newest records, newest first], pending: [{run, proposal}], lines: [every line of
me/notes.md with where it came from], file: {exists, chars, max}, keepRuns}. Every line, added line and proposal carries `chatName` and `project` (the project's name, or
null for a loose chat) so a page can say where it came from. POST actions: undo {run}, answer {run, proposal, answer}, remove {line}: take one line out of me/notes.md as
its own change that can be undone.
Each function returns (status, body): 404 for something that is not there, 400 for a bad request, 409 when Undo would lose a later edit.
"""

from __future__ import annotations

import json
from collections.abc import Callable

from .chatdirs import ChatDirs
from .limits import CONSOLIDATE_KEEP_RUNS, ME_NOTE_MAX_CHARS
from .me_changes import Changes, describe
from .me_job import CONSOLIDATE_JOB_ID
from .memory_files import BadRequest, Conflict, NotFound
from .schedule import JobError, Scheduler
from .workspaces import Workspaces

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


def _where(dirs: ChatDirs, names: Callable[[list[str]], dict[str, str]], items: list[dict]) -> list[dict]:
    """The same items with `chatName` (the chat's name, or "" when it was deleted) and `project` (the project's name, or None for a loose chat)."""
    chats = sorted({i["chat"] for i in items if isinstance(i.get("chat"), str)})
    try:
        said = names(chats) if chats else {}
    except (OSError, ValueError):
        said = {}
    spaces = Workspaces(dirs)
    projects: dict[str, str | None] = {}
    out = []
    for item in items:
        scope = item.get("scope")
        if isinstance(scope, str) and scope != "me" and scope not in projects:
            try:
                record = spaces.read(scope)
            except (OSError, ValueError):
                record = None
            projects[scope] = record.name if record is not None else "a project"
        out.append({**item, "chatName": said.get(item.get("chat") or "", ""), "project": projects.get(scope) if isinstance(scope, str) and scope != "me" else None})
    return out


def _described(dirs: ChatDirs, names: Callable[[list[str]], dict[str, str]], record: dict) -> dict:
    view = describe(record)
    view["added"] = _where(dirs, names, view["added"])
    view["proposals"] = _where(dirs, names, view["proposals"])
    return view


def get(dirs: ChatDirs | None, scheduler: Scheduler | None, names: Callable[[list[str]], dict[str, str]] = lambda ids: {}) -> tuple[int, dict]:
    if dirs is None:
        return 404, {"error": "the Memory page is not enabled"}
    changes = Changes(dirs)
    runs = changes.runs()
    try:
        text, exists = changes.read_target()
    except BadRequest:
        text, exists = "", True
    pending = [{"run": run, "proposal": _where(dirs, names, [proposal])[0]} for run, proposal in changes.pending()]
    try:
        lines = _where(dirs, names, changes.lines())
    except BadRequest:
        lines = []
    return 200, {"job": _job(scheduler), "runs": [_described(dirs, names, r) for r in runs[:SHOWN_RUNS]], "pending": pending, "lines": lines,
                 "file": {"exists": exists, "chars": len(text), "max": ME_NOTE_MAX_CHARS}, "keepRuns": CONSOLIDATE_KEEP_RUNS}


def post(dirs: ChatDirs | None, action: str, raw: bytes, names: Callable[[list[str]], dict[str, str]] = lambda ids: {}) -> tuple[int, dict]:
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
            return 200, _described(dirs, names, changes.undo(body.get("run")))
        if action == "answer":
            return 200, _described(dirs, names, changes.resolve(body.get("run"), body.get("proposal"), body.get("answer")))
        if action == "remove":
            return 200, _described(dirs, names, changes.remove_line(body.get("line")))
    except NotFound as error:
        return 404, {"error": str(error)}
    except Conflict as error:
        return 409, {"error": str(error)}
    except BadRequest as error:
        return 400, {"error": str(error)}
    except OSError:
        return 500, {"error": "the file could not be changed"}
    return 404, {"error": "no such action"}
