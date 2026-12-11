"""The HTTP side of the task list (tasks.py): GET /api/tasks, and GET /api/tasks?open=1 for the tasks that are not done.

Each function returns (status, body). Done tasks are never removed and only open ones count toward MAX_TASKS, so the whole list has no
ceiling; the open ones do (MAX_TASKS). Home shows only open tasks, so it asks for `open=1` and never reads the finished history.
A call with no `open` still gets the whole list, so an older desktop build keeps working.
"""

from __future__ import annotations

from urllib.parse import parse_qs

from .tasks import TaskBook


def get(tasks: TaskBook | None, query: str) -> tuple[int, dict]:
    """GET /api/tasks: {"tasks": [...]}, the open ones alone with `open=1`."""
    if tasks is None:
        return 404, {"error": "tasks are not enabled"}
    rows = tasks.list()
    if parse_qs(query).get("open", [""])[0] == "1":
        rows = [task for task in rows if task["status"] != "done"]
    return 200, {"tasks": rows}
