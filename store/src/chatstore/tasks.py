"""The task list: things the assistant is doing for the person, and things waiting for the person to review.

    ~/.llama-ui-lab/schedule/tasks.json   (0600)

A task has a status: todo -> doing -> review -> done, or `input` when the assistant is stuck.
  todo / doing   the assistant's to do (doing with a `job`: it is scheduled to run on its own)
  review         the assistant finished and the PERSON has to look: `note` says what to check
  input          the assistant could not finish and needs the PERSON's answer: `note` is the question
  done           closed
Tasks come from chats: the assistant files what needs doing as it talks with the person (there is no form for it).
Rules the code keeps, because the assistant writes here and a stranger's page may have steered it:
  * only the person can close a task that is in review, send it back, or delete it (the assistant can ask for review);
  * text is plain and short; at most MAX_TASKS tasks; the history of what was said is kept (the last MAX_LOG entries).
A task can be sent off to run on its own: schedule.py makes a one-time job for it, and when that job ends the task
moves to review with the job's report as the note (see Scheduler.on_finish).
"""

from __future__ import annotations

import json
import os
import re
import secrets
import threading
import time
from collections.abc import Callable
from pathlib import Path

from .updates import clean

STATUSES = ("todo", "doing", "review", "input", "done")
MAX_TASKS = 100
MAX_LOG = 20
TASK_ID = re.compile(r"^t-[0-9a-f]{8}$")


class TaskError(ValueError):
    """The request cannot be done."""


class TaskBook:
    def __init__(self, file: Path, clock: Callable[[], float] = time.time) -> None:
        self.file = file
        self.clock = clock
        self._lock = threading.RLock()

    def _read(self) -> list[dict]:
        try:
            data = json.loads(self.file.read_text(encoding="utf-8"))
        except (OSError, json.JSONDecodeError):
            return []
        tasks = [t for t in data if isinstance(t, dict) and TASK_ID.match(str(t.get("id", "")))] if isinstance(data, list) else []
        for task in tasks:  # tasks written before a run was recorded have no origin: they list as "no run"
            task.setdefault("fromJob", None)
            task.setdefault("fromRun", None)
        return tasks

    def _write(self, tasks: list[dict]) -> None:
        self.file.parent.mkdir(parents=True, exist_ok=True)
        temp = self.file.with_suffix(".tmp")
        with open(temp, "w", encoding="utf-8") as handle:
            handle.write(json.dumps(tasks, indent=1))
            handle.flush()
            os.fsync(handle.fileno())
        os.chmod(temp, 0o600)
        os.replace(temp, self.file)

    def list(self) -> list[dict]:
        with self._lock:
            return self._read()

    def get(self, task_id: str) -> dict:
        for task in self.list():
            if task["id"] == task_id:
                return task
        raise TaskError(f"no task {task_id}")

    def _save(self, task: dict) -> dict:
        tasks = [t for t in self._read() if t["id"] != task["id"]]
        task["updated"] = self.clock()
        tasks.append(task)
        tasks.sort(key=lambda t: t["created"])
        self._write(tasks)
        return task

    @staticmethod
    def _log(task: dict, who: str, text: str) -> None:
        if text:
            task["log"] = (task.get("log", []) + [{"t": time.time(), "who": who, "text": text}])[-MAX_LOG:]

    def create(self, title: object, details: object = "", who: str = "assistant", source: object = None) -> dict:
        title = clean(title, 120)
        if not title:
            raise TaskError("a task needs a title")
        with self._lock:
            if sum(1 for t in self._read() if t["status"] != "done") >= MAX_TASKS:
                raise TaskError(f"there are already {MAX_TASKS} open tasks: close some first")
            now = self.clock()
            task = {"id": "t-" + secrets.token_hex(4), "title": title, "details": clean(details, 2000), "status": "todo", "note": "",
                    "created": now, "updated": now, "createdBy": who if who in ("assistant", "person") else "assistant",
                    "source": clean(source, 80) if source else None, "job": None, "fromJob": None, "fromRun": None, "log": []}
            return self._save(task)

    def update(self, task_id: str, who: str, title: object = None, details: object = None, status: object = None, note: object = None, comment: object = None) -> dict:
        if who not in ("assistant", "person"):
            raise TaskError("who must be assistant or person")
        with self._lock:
            task = self.get(task_id)
            was = task["status"]
            if title is not None:
                task["title"] = clean(title, 120) or task["title"]
            if details is not None:
                task["details"] = clean(details, 2000)
            if status is not None:
                if status not in STATUSES:
                    raise TaskError(f"status must be one of: {', '.join(STATUSES)}")
                if who == "assistant" and was == "review" and status in ("done", "todo", "doing"):
                    raise TaskError("this task is waiting for the person's review: only they can close it or send it back")
                if who == "assistant" and was == "done":
                    raise TaskError("this task is done: only the person can reopen it")
                task["status"] = status
            if note is not None:
                task["note"] = clean(note, 1000)
                self._log(task, who, task["note"])
            if comment is not None:
                self._log(task, who, clean(comment, 500))
            if task["status"] == "review" and not task["note"] and was != "review":
                raise TaskError("a task for review needs a note saying what the person should check")
            if task["status"] == "input" and was != "input" and (note is None or not task["note"]):
                raise TaskError("a task that needs the person's input needs a note with the question to answer")
            return self._save(task)

    def set_origin(self, task_id: str, job_id: str, run_id: str) -> dict:
        """Remember the scheduled job and run that made this task, so the person can open that run's chat from it."""
        with self._lock:
            task = self.get(task_id)
            task["fromJob"] = job_id
            task["fromRun"] = run_id or None
            return self._save(task)

    def link_job(self, task_id: str, job_id: str) -> dict:
        with self._lock:
            task = self.get(task_id)
            task["job"] = job_id
            task["status"] = "doing"
            return self._save(task)

    def unlink_job(self, task_id: str) -> dict:
        """The background run was not approved (or was undone): back to the to-do list."""
        with self._lock:
            task = self.get(task_id)
            task["job"] = None
            task["status"] = "todo"
            return self._save(task)

    def finish_job(self, task_id: str, ok: bool, text: str) -> None:
        """The background run for this task ended: ask the person to review its report (or what went wrong)."""
        with self._lock:
            try:
                task = self.get(task_id)
            except TaskError:
                return
            task["job"] = None
            task["status"] = "review"
            task["note"] = clean(text or ("It finished with no report." if ok else "It failed."), 1000) if ok else clean("The background run failed: " + (text or "no reason given"), 1000)
            self._log(task, "assistant", task["note"])
            self._save(task)

    def delete(self, task_id: str, who: str) -> None:
        with self._lock:
            task = self.get(task_id)
            if who == "assistant" and task["status"] in ("review", "input", "done"):
                raise TaskError("only the person can delete a task that is in review or done")
            self._write([t for t in self._read() if t["id"] != task_id])
