"""A task that needs the person, opened as a chat: the question is the first message and the person can ask anything or answer.

POST /api/tasks/chat {id} -> {conversationId, created}. The conversation is built once (id `task-<task id>`) and is the same one
every time after, so what the person already wrote is never overwritten. `taskId` is the marker the UI reads to show the task card
above the composer (a reply in this chat answers the task); `hiddenFromRecents` keeps it out of the sidebar's Recents.
"""

from __future__ import annotations

import threading
import time

from .db import Store
from .tasks import TaskBook

_lock = threading.Lock()


def open_task_chat(store: Store, book: TaskBook, task_id: object) -> dict:
    task = book.get(str(task_id))  # raises TaskError for an unknown task (the server answers 400)
    conv_id = "task-" + task["id"]
    with _lock:
        if store.get_many("conversations", [conv_id])[0] is not None:
            return {"conversationId": conv_id, "created": False}
        now = int(time.time() * 1000)
        text = task["note"] or task["details"] or task["title"]
        header = "Needs your input" if task["status"] == "input" else "About this task"
        base = {"convId": conv_id, "type": "text", "children": [], "toolCalls": "", "timestamp": now}
        root = {**base, "id": f"{conv_id}-root", "type": "root", "role": "system", "parent": None, "content": ""}
        question = {**base, "id": f"{conv_id}-q", "role": "assistant", "parent": root["id"], "content": f"{header}: {task['title']}\n\n{text}", "timestamp": now + 1}
        root["children"] = [question["id"]]
        conv = {"id": conv_id, "name": task["title"][:120], "lastModified": now, "currNode": question["id"], "taskId": task["id"], "hiddenFromRecents": True}
        store.put("messages", [root, question])
        store.put("conversations", [conv])  # last, so a half-written chat is never listed
    return {"conversationId": conv_id, "created": True}
