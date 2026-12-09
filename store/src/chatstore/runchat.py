"""A scheduled run opened as a chat, so the person can read what it did and reply to continue it.

POST /api/schedule/run-chat {job, run} -> {conversationId, created}. The conversation is built once from the run's record
(schedule.py keeps them as <job folder>/runs/<file>.json, jobfolders.py) and is the same one every time after:

    conversation id   sched-<job>-<run>        run = the record's own "id" if it has one, else the file's name without .json
    conversation      {id, name "<job name> - <time>", lastModified, currNode = the final answer,
                       scheduledRun {job, run, at (ms), manual, status, steps, parentConvId, parentTitle}, hiddenFromRecents: true}
    messages          root > system (the job block, jobparent.job_block) > user (the job's instructions) > per step: assistant (toolCalls: one call, as text)
                      > tool (toolCallId, the step's result) ... > assistant (the answer, or the error for a run that failed)

`parentConvId` is the chat that made the job (None for a task, a built-in or an old job), `parentTitle` its name (None once it is deleted);
the page shows "Scheduled from <chat>" from them. The system message holds a short note: the job id, name, schedule, last status, its
instructions and the parent chat, so the model can answer questions about the run (the UI keeps the default principles in front of it).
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
from .jobparent import job_block, parent_title
from .schedule import JobBook, JobError

RUN_ID = re.compile(r"^[A-Za-z0-9_-]{1,80}$")
_lock = threading.Lock()
LIVE = {"running"}  # statuses of a run that has not ended: the chat is rebuilt on every open until it has
UNFINISHED = {  # what the final message says when the record has no error text of its own
    "timeout": "It took too long, so it was stopped before it wrote a report.",
    "busy": "The model was busy with your chat, so it did not run. It will try again next time.",
    "interrupted": "Margin was closed while it was running, so it did not finish.",
    "stopped": "You stopped it before it wrote a report.",
    "skipped": "It was not run: it was changed or paused before its turn.",
    "missed": "It was due while Margin was closed, so it was not run.",
}


class NotFound(JobError):
    """No such job or run (the server answers 404)."""


def conversation_id(job_id: str, run_id: str) -> str:
    return f"sched-{job_id}-{run_id}"


def find_run(book: JobBook, job_id: str, run_id: object) -> dict:
    """The run's record, with its id filled in. Raises NotFound for an unknown job or run."""
    book.get(job_id)  # raises JobError for an unknown job: turned into NotFound below
    if not isinstance(run_id, str) or not RUN_ID.match(run_id):
        raise NotFound("no such run")
    folder = book.runs_path(job_id)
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


def _build(job: dict, record: dict, store: Store) -> tuple[dict, list[dict]]:
    run_id = record["id"]
    conv_id = conversation_id(job["id"], run_id)
    at = _ms(record.get("started"))
    status = str(record.get("status", ""))

    def message(key: str, role: str, parent: str | None, content: str, offset: int, kind: str = "text") -> dict:
        return {"id": f"{conv_id}-{key}", "convId": conv_id, "type": kind, "role": role, "parent": parent, "children": [],
                "content": content, "timestamp": at + offset, "toolCalls": ""}

    root = message("root", "system", None, "", 0, "root")
    # the system message (a child of the root, as the UI writes the person's own) tells the model which job this run belongs to and which chat made it
    note = message("sys", "system", root["id"], job_block(store, job), 0, "system")
    prompt = record.get("prompt") if isinstance(record.get("prompt"), str) else job.get("prompt", "")
    chain = [root, note, message("user", "user", note["id"], str(prompt), 1)]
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
    elif status in LIVE:  # still going: no fake answer and no failure. The chat shows its working indicator until this fills in.
        text = ""
    else:  # no fake answer: say what went wrong
        text = str(record.get("error") or UNFINISHED.get(status) or f"This run ended without a report ({status or 'unknown'}).")
    final = message("final", "assistant", chain[-1]["id"], text, offset)
    chain.append(final)
    for parent, child in zip(chain, chain[1:]):
        parent["children"] = [child["id"]]
    when = time.strftime("%b %-d, %H:%M", time.localtime(at / 1000))
    conv = {"id": conv_id, "name": f"{job.get('name', 'Scheduled run')} - {when}"[:120], "lastModified": _ms(record.get("finished") or record.get("started")),
            "currNode": final["id"],
            "scheduledRun": {"job": job["id"], "run": run_id, "at": at, "manual": record.get("trigger") == "manual", "status": status,
                            "steps": len([x for x in record.get("steps") or [] if isinstance(x, dict)]),
                            "parentConvId": job.get("parent"), "parentTitle": parent_title(store, job)},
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
        existing = store.get_many("conversations", [conv_id])[0]
        conv, messages = _build(job, record, store)
        if existing is None:
            store.put("messages", messages)
            store.put("conversations", [conv])  # last, so a half-written chat is never listed
            return {"conversationId": conv_id, "created": True}
        raw = existing.get("scheduledRun")
        shown = raw if isinstance(raw, dict) else {}
        if all(k in shown and shown[k] == conv["scheduledRun"][k] for k in ("status", "steps", "parentConvId", "parentTitle")):
            return {"conversationId": conv_id, "created": False}
        # the run moved on (a step finished, or it ended): rebuild it. The ids are fixed, so the rebuilt rows REPLACE the old ones.
        # A chat the person already continued keeps its own messages and its place: only the run's own rows are refreshed, and the
        # final row keeps the replies hung under it.
        old_final = store.get_many("messages", [f"{conv_id}-final"])[0]
        if old_final is not None:
            messages[-1]["children"] = old_final.get("children") or []
        store.put("messages", messages)
        store.put("conversations", [{**existing, "scheduledRun": conv["scheduledRun"], "lastModified": conv["lastModified"]}])
    return {"conversationId": conv_id, "created": False}
