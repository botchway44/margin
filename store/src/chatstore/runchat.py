"""A scheduled run opened as a chat, so the person can read what it did and reply to continue it.

POST /api/schedule/run-chat {job, run} -> {conversationId, created}. The conversation is built once from the run's record
(schedule.py keeps them as <runs>/<job>/<file>.json) and is the same one every time after:

    conversation id   sched-<job>-<run>        run = the record's own "id" if it has one, else the file's name without .json
    conversation      {id, name "<job name> - <time>", lastModified, currNode = the final answer,
                       scheduledRun {job, run, at (ms), manual, status}, hiddenFromRecents: true}
    messages          root (system) > user (the job's instructions) > per step: assistant (toolCalls: one call, as text)
                      > tool (toolCallId, the step's result) ... > assistant (the answer, or the error for a run that failed)

`scheduledRun` is the marker the UI reads to label the first message "Ran on schedule". `hiddenFromRecents` is the field the
sidebar's Recents list filters on, so these chats show only from the job page (a reply keeps them out of Recents too).
Nothing here touches the notebook: the UI syncs a chat to it as usual, and then mail and calendar results are hidden by the
same rule as in any chat (notebook.py). Opening a run never overwrites a chat the person already continued.
"""

from __future__ import annotations

import json
import re
import threading
import time

from .db import Store
from .schedule import JobBook, JobError

RUN_ID = re.compile(r"^[A-Za-z0-9_-]{1,80}$")
_lock = threading.Lock()


class NotFound(JobError):
    """No such job or run (the server answers 404)."""


def conversation_id(job_id: str, run_id: str) -> str:
    return f"sched-{job_id}-{run_id}"


def find_run(book: JobBook, job_id: str, run_id: object) -> dict:
    """The run's record, with its id filled in. Raises NotFound for an unknown job or run."""
    book.get(job_id)  # raises JobError for an unknown job: turned into NotFound below
    if not isinstance(run_id, str) or not RUN_ID.match(run_id):
        raise NotFound("no such run")
    folder = book.runs_dir / job_id
    for path in sorted(folder.glob("*.json")) if folder.is_dir() else []:
        try:
            record = json.loads(path.read_text(encoding="utf-8"))
        except (json.JSONDecodeError, OSError):
            continue
        if isinstance(record, dict) and (record.get("id") if isinstance(record.get("id"), str) else path.stem) == run_id:
            return {**record, "id": run_id}
    raise NotFound(f"job {job_id} has no run {run_id}")


def _ms(seconds: object) -> int:
    return int(float(seconds) * 1000) if isinstance(seconds, (int, float)) else int(time.time() * 1000)


def _build(job: dict, record: dict) -> tuple[dict, list[dict]]:
    run_id = record["id"]
    conv_id = conversation_id(job["id"], run_id)
    at = _ms(record.get("started"))
    status = str(record.get("status", ""))

    def message(key: str, role: str, parent: str | None, content: str, offset: int, kind: str = "text") -> dict:
        return {"id": f"{conv_id}-{key}", "convId": conv_id, "type": kind, "role": role, "parent": parent, "children": [],
                "content": content, "timestamp": at + offset, "toolCalls": ""}

    root = message("root", "system", None, "", 0, "root")
    prompt = record.get("prompt") if isinstance(record.get("prompt"), str) else job.get("prompt", "")
    chain = [root, message("user", "user", root["id"], str(prompt), 1)]
    offset = 2
    for i, step in enumerate(record.get("steps") or []):
        if not isinstance(step, dict):
            continue
        call_id = f"call-{i}"
        assistant = message(f"a{i}", "assistant", chain[-1]["id"], "", offset)
        assistant["toolCalls"] = json.dumps([{"id": call_id, "type": "function",
                                              "function": {"name": str(step.get("tool", "")), "arguments": str(step.get("args", ""))}}])
        tool = message(f"t{i}", "tool", assistant["id"], str(step.get("result", "")), offset + 1)
        tool["toolCallId"] = call_id
        chain += [assistant, tool]
        offset += 2
    if status == "ok":
        text = str(record.get("answer", ""))
    else:  # no fake answer: say what went wrong
        text = str(record.get("error") or f"This run did not finish ({status or 'unknown'}).")
    final = message("final", "assistant", chain[-1]["id"], text, offset)
    chain.append(final)
    for parent, child in zip(chain, chain[1:]):
        parent["children"] = [child["id"]]
    when = time.strftime("%b %-d, %H:%M", time.localtime(at / 1000))
    conv = {"id": conv_id, "name": f"{job.get('name', 'Scheduled run')} - {when}"[:120], "lastModified": _ms(record.get("finished") or record.get("started")),
            "currNode": final["id"],
            "scheduledRun": {"job": job["id"], "run": run_id, "at": at, "manual": record.get("trigger") == "manual", "status": status},
            "hiddenFromRecents": True}
    return conv, chain


def open_run(store: Store, book: JobBook, job_id: object, run_id: object) -> dict:
    if not isinstance(job_id, str) or not isinstance(run_id, str):
        raise JobError("job and run are required")
    try:
        job = book.get(job_id)
    except JobError as error:
        raise NotFound(str(error)) from error
    record = find_run(book, job_id, run_id)
    conv_id = conversation_id(job_id, run_id)
    with _lock:
        if store.get_many("conversations", [conv_id])[0] is not None:
            return {"conversationId": conv_id, "created": False}
        conv, messages = _build(job, record)
        store.put("messages", messages)
        store.put("conversations", [conv])  # last, so a half-written chat is never listed
    return {"conversationId": conv_id, "created": True}
