"""JOB.md: the short index the CODE writes into every job folder (C-258 slice 1, docs/plans/memory-v2.md "job folder").

Like CHAT.md and ME.md it says what a folder is and what is in it. The store writes it when a job is saved (a run's end is a save too:
the scheduler records lastRun and lastStatus with `JobBook.update`), and the model's file tools never write it (jobguard.py).

Rules:
- The first line is `MADE_BY_CODE`. A JOB.md without it is not ours (someone wrote it) and is never overwritten.
- A link, a hard link or anything that is not a plain file at that name is skipped, never written through.
- Unchanged text is not written again.
- It holds ids, the schedule, the status and times only. Never the job's prompt, notes or run text.
- A rebuild never reads it: job.json is the record. A rebuild's save writes a fresh JOB.md.
"""

from __future__ import annotations

import os
import stat
import time
from pathlib import Path

from .safefile import write_private

MADE_BY_CODE = "<!-- Margin writes this index and keeps it current. Edits are overwritten. -->"
NAME = "JOB.md"
MAX_LINE = 80


def _line(value: object) -> str:
    """One short line of plain text: whitespace (newlines too) folded to single spaces, cut."""
    return " ".join(str(value).split())[:MAX_LINE]


def _when(value: object) -> str:
    if isinstance(value, bool) or not isinstance(value, (int, float)):
        return "none yet"
    try:
        return time.strftime("%Y-%m-%d %H:%M", time.localtime(value))
    except (OverflowError, OSError, ValueError):
        return "none yet"


def _status(job: dict) -> str:
    if job.get("enabled") is True:
        return "on"
    return "paused after repeated failures" if job.get("pausedByFailure") else "paused"


def render(folder: Path, job: dict) -> str:
    parent = job.get("parent")
    chat = f"chat {_line(parent)} (jobs/ of that chat's folder)" if isinstance(parent, str) and parent else "no chat (kept in me/jobs)"
    last = job.get("lastStatus")
    lines = [
        MADE_BY_CODE,
        f"# Job: {_line(job.get('name', ''))}",
        "",
        f"This folder: {folder}",
        "",
        f"- id: {_line(job.get('id', ''))}",
        f"- schedule: {_line(job.get('schedule', ''))}",
        f"- made in: {chat}",
        f"- status: {_status(job)}",
        f"- last run: {_when(job.get('lastRun'))}" + (f", ended {_line(last)}" if last else ""),
        f"- runs so far: {_line(job.get('runs', 0))}",
        "",
        "What is here (open a file with your file tools):",
        "",
        "- job.json: the job's own record (the store writes it)",
        "- rules.md: how this job should behave" + (" (present)" if (folder / "rules.md").is_file() else ""),
        "- progress.md: where this job is, written for the next run" + (" (present)" if (folder / "progress.md").is_file() else ""),
        "- notes.md: the job's own notes, shown to the next run as data" + (" (present)" if (folder / "notes.md").is_file() else ""),
        "- work/: files made for this job; each save keeps the earlier version in work/.versions (read-only)" + (" (present)" if (folder / "work").is_dir() else ""),
        "- notebook/runs.jsonl: what each run did",
        "- runs/: the run records",
        "",
        "Progress: [progress.md](progress.md)",
    ]
    return "\n".join(lines) + "\n"


def write_index(folder: Path, job: dict) -> bool:
    """Write folder/JOB.md for the job. True when it was written. A file that is not ours, a link, a hard link or a folder is left alone."""
    path = folder / NAME
    text = render(folder, job)
    try:
        found = os.lstat(path)
    except FileNotFoundError:
        found = None
    if found is not None:
        if not stat.S_ISREG(found.st_mode) or found.st_nlink > 1:
            return False  # a link, a folder or a hard link: never written through
        with open(path, "rb") as handle:
            current = handle.read(len(text.encode("utf-8")) + 1).decode("utf-8", errors="replace")
        if current == text or not current.startswith(MADE_BY_CODE):
            return False  # up to date, or not written by the code
    write_private(path, text.encode("utf-8"))
    return True
