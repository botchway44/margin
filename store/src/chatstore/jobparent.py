"""The chat a scheduled job was made in (the job's `parent`), and the short block a run chat tells the model about its job.

A job made by the model's schedule_create tool inside a chat stores that chat's id as `parent`. A job made any other way (a task,
a built-in job, a job from before this field) has `parent: None`. The id is checked here, at the edge, before it is stored: it must
have the shape of a chat id (never a path) AND be a chat the store really holds. It is only ever a label to read and a link to follow:
a file path is built from it only by chatdirs.py, after the same plain-id check. Deleting the chat never deletes the job: the store moves it
to me/jobs and clears this link (Scheduler.detach_chats; jobfolders.py). A job whose chat vanished some other way still shows "chat deleted".
"""

from __future__ import annotations

import re
from collections.abc import Callable

from .db import Store
from .schedule import JobError

CHAT_ID = re.compile(r"^[A-Za-z0-9_-]{1,80}$")


def check_parent(store: Store, parent: object) -> str | None:
    """The parent chat id to store: None when the request names none; JobError for a malformed or unknown one."""
    if parent is None or parent == "":
        return None
    if not isinstance(parent, str) or not CHAT_ID.match(parent):
        raise JobError("the chat this job was made in is not a valid chat id")
    if store.get_many("conversations", [parent])[0] is None:
        raise JobError("the chat this job was made in does not exist")
    return parent


def parent_title(store: Store, job: dict) -> str | None:
    """The parent chat's name, or None when the job has no parent or the chat is gone."""
    parent = job.get("parent")
    if not isinstance(parent, str):
        return None
    chat = store.get_many("conversations", [parent])[0]
    return str(chat.get("name") or "Untitled chat") if chat else None


def parent_project(job: dict, workspace_name_of: Callable[[str], str | None]) -> str | None:
    """The NAME of the project (workspace) the parent chat is in, or None: the job has no parent chat, or the lookup gives no name
    (no workspace, an implicit one that is not a project, a deleted workspace). Pure: the lookup is passed in."""
    parent = job.get("parent")
    if not isinstance(parent, str):
        return None
    return workspace_name_of(parent)


def job_block(store: Store, job: dict) -> str:
    """What a run chat tells the model about its job: name, instructions, schedule, last status, and the chat that made it."""
    parent = job.get("parent")
    title = parent_title(store, job)
    if not isinstance(parent, str):
        made = "not made in a chat"
    elif title is None:
        made = f"made in chat {parent}, which has been deleted"
    else:
        made = f'made in the chat "{title}" (id {parent})'
    return (f"This chat is one run of a scheduled job. The job is {job.get('id')}, \"{job.get('name', '')}\", {made}.\n"
            f"Schedule: {job.get('schedule', '')}. Last status: {job.get('lastStatus') or 'none yet'}.\n"
            f"What the job was told to do:\n{job.get('prompt', '')}")


def find_parent(store: Store, job_id: str) -> str | None:
    """The one chat whose schedule_create tool result holds this job id; None when there is none or more than one (never a guess)."""
    chats: set[str] = set()
    for tool in store.messages_containing("tool", job_id):
        conv = tool.get("convId")
        if not isinstance(conv, str) or conv.startswith(("sched-", "task-")) or not CHAT_ID.match(conv):
            continue
        call = store.get_many("messages", [str(tool.get("parent"))])[0]
        if call is not None and "schedule_create" in str(call.get("toolCalls", "")) and job_id in str(tool.get("content", "")):
            chats.add(conv)
    found = next(iter(chats)) if len(chats) == 1 else None
    return found if found is not None and store.get_many("conversations", [found])[0] is not None else None


def backfill_parents(store: Store, jobs: list[dict]) -> dict[str, str]:
    """One-time, best effort: job id -> parent chat for the jobs that have none and whose chat is found. Built-in and task jobs are skipped.
    Writes nothing: the caller applies the result."""
    found: dict[str, str] = {}
    for job in jobs:
        if job.get("parent") or job.get("system") or job.get("task"):
            continue
        parent = find_parent(store, str(job["id"]))
        if parent is not None:
            found[str(job["id"])] = parent
    return found


def main(argv: list[str] | None = None) -> int:
    """python -m chatstore.jobparent --db chats.db --schedule-dir DIR [--apply]: show (or fill in) the parents of old jobs."""
    import argparse
    from pathlib import Path

    from .schedule import JobBook

    parser = argparse.ArgumentParser(prog="chatstore.jobparent")
    parser.add_argument("--db", required=True)
    parser.add_argument("--schedule-dir", required=True)
    parser.add_argument("--apply", action="store_true", help="write the parents; without it, only list them")
    args = parser.parse_args(argv)
    store, book = Store(args.db), JobBook(Path(args.schedule_dir))
    found = backfill_parents(store, book.list())
    for job_id, parent in found.items():
        print(f"{job_id} -> {parent}" + ("" if args.apply else "  (dry run)"))
        if args.apply:
            book.update(job_id, parent=parent)
    print(f"{len(found)} of {len(book.list())} jobs {'filled in' if args.apply else 'would be filled in'}; the rest stay empty")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
