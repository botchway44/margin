"""The background-command routes (board C-166 S10): list, read output, detach and stop. server.py checks the page token and passes the conversation header;
every call here names the conversation and finds only that conversation's jobs, so another chat's job id answers 404 exactly like an id that never existed."""

from __future__ import annotations

from .chatdirs import SAFE_ID
from .fence_jobs import JOBS, Job

Answer = tuple[int, dict[str, object]]


def _no(status: int, message: str) -> Answer:
    return status, {"error": message}


def task_of(job: Job) -> dict[str, object]:
    """The job as the page's task list shows it."""
    return {"id": job.id, "command": job.command, "description": "", "cwd": job.cwd, "started_at": int(job.started_at), "status": job.status, "offset": job.offset}


def _job(conv: str, raw: object) -> Job | Answer:
    if not SAFE_ID.fullmatch(conv):
        return _no(400, "Send the conversation id (x-conversation-id).")
    try:
        job_id = int(str(raw))
    except ValueError:
        return _no(400, "Send the job id as a number.")
    job = JOBS.get(conv, job_id)
    return job if job is not None else _no(404, "That background command is not known here.")


def listing(conv: str) -> Answer:
    if not SAFE_ID.fullmatch(conv):
        return _no(400, "Send the conversation id (x-conversation-id).")
    return 200, {"jobs": [task_of(job) for job in JOBS.running(conv)]}


def output(conv: str, raw_id: object, raw_from: object) -> Answer:
    job = _job(conv, raw_id)
    if not isinstance(job, Job):
        return job
    try:
        start = max(int(str(raw_from or 0)), 0)
    except ValueError:
        return _no(400, "from is a byte offset.")
    text, nxt, skipped = job.read(start)
    answer: dict[str, object] = {**task_of(job), "output": text, "next": nxt}
    if skipped:
        answer["skipped"] = skipped
    return 200, answer


def stop(conv: str, raw_id: object) -> Answer:
    job = _job(conv, raw_id)
    if not isinstance(job, Job):
        return job
    JOBS.stop(conv, job.id)
    job.stopped = job.stopped or not job.finished
    return 200, {**task_of(job), "status": "stopped" if job.stopped else job.status}


def detach(conv: str, body: dict[str, object]) -> Answer:
    job = _job(conv, body.get("id"))
    if not isinstance(job, Job):
        return job
    if not JOBS.detach(conv, job.id):
        return _no(409, "That command has already ended.")
    return 200, task_of(job)
