"""What the model's file tools may NOT do inside the two places the folder guard lets them into (`me/` and the chat's folder).

Scheduled jobs keep their folders there (`<chat folder>/jobs/<job>/`, `me/jobs/<job>/`), and a job folder holds things a chat's model
must never change or read freely: `job.json` (the approval signature and the fields a rebuild restores), the run records (tool results
that may be mail), the run notebook. So, for any path in a job zone:

  write   refused, except `rules.md` and `progress.md` of a job whose PARENT (from jobs.json, which only the store writes) is the chat
          the folder sits in. Nothing under `me/jobs/` is writable from a chat at all (built-in, task and detached jobs have no editor yet:
          an editor for the notes of `me/jobs` is a follow-up). The one other exception: a run opened as a chat keeps working in its own folder (`jobs/<job>/runs/<run>/`).
  read    in a chat's own jobs, allowed. Under `me/jobs/`, only `rules.md` and `progress.md`: run records, job.json and notebooks are refused,
          and so is a search from a folder that would walk through them (`me/` itself).

  episodes  the model's file tools never WRITE under `<chat folder>/episodes/` (transcripts, ledgers, summary-tree nodes): the store writes them, and the
          tree trusts a node file once its shape is checked. Reads are allowed.

  pins    the model's file tools never WRITE a chat's two pin files, `pins.jsonl` and `pins.older.jsonl` (the store writes them, pins.py, and puts what they
          hold into the prompt as data). Reads are allowed. Refused by NAME (Unicode-folded and case-folded: `pinſ.jsonl` is the same file on a case-insensitive
          disk) and by IDENTITY (the path is the same file as one of them, os.path.samestat, so any other spelling or a hard link is caught). This holds for a run
          opened as a chat too. Other files that begin with "pins." (set-aside copies, a person's own) are not the store's live files and stay writable.

The shell is held to the write rule for every path it NAMES, but it is not fenced: a command such as `cd .. && echo > ...` reaches the
schedule folder (docs/SECURITY.md). The approval and deleted-job files live in the schedule folder, which is in no chat's allowed list, so the
model's FILE tools are blocked from them; that is all this guard claims.
"""

from __future__ import annotations

import os
from collections.abc import Callable
from pathlib import Path

from .chatdirs import PIN_NAMES, ChatDirs

EDITABLE = ("rules.md", "progress.md")


def _below(real: str, base: Path) -> list[str] | None:
    """The path components of `real` under `base`, found by asking the disk (so another upper/lower-case spelling of the same folder is
    still recognised); None when `real` is not under it."""
    try:
        target = os.stat(base)
    except OSError:
        return None
    parts: list[str] = []
    q = real
    while True:
        try:
            if os.path.samestat(os.stat(q), target):
                return list(reversed(parts))
        except OSError:
            pass
        parent = os.path.dirname(q)
        if parent == q:
            return None
        parts.append(os.path.basename(q))
        q = parent


def _lexical(folder: str, base: Path) -> list[str] | None:
    try:
        return list(Path(folder).relative_to(base).parts)
    except ValueError:
        return None


def _is_pin_place(dirs: ChatDirs, own: Path | None, real: str) -> bool:
    """Is `real` at the top of a chat's folder, where pins.py writes (including the folder of a run opened as a chat)? A file the model
    made deeper, in `work/`, is its own."""
    folder = os.path.dirname(real)
    chat = _below(folder, dirs.chats) or _lexical(folder, dirs.chats)  # the disk answers first; a folder not made yet is judged by its spelling
    if chat is not None:
        return len(chat) == 1 or (len(chat) == 5 and chat[1].lower() == "jobs" and chat[3].lower() == "runs")
    job = _below(folder, dirs.me)
    if job is not None:
        return len(job) == 4 and job[0].lower() == "jobs" and job[2].lower() == "runs"
    return own is not None and _below(folder, own) == []


def _is_pin_file(dirs: ChatDirs, own: Path | None, real: str) -> bool:
    folder = os.path.dirname(real)
    if not _is_pin_place(dirs, own, real):
        return False
    if ChatDirs.is_pin_name(os.path.basename(real)):
        return True
    try:
        mine = os.stat(real)
    except OSError:
        return False  # not there yet: only its name could matter, and it is not one
    for name in sorted(PIN_NAMES):
        try:
            if os.path.samestat(mine, os.stat(os.path.join(folder, name))):
                return True
        except OSError:
            continue
    return False


def make_refuse(dirs: ChatDirs, parent_of: Callable[[str], str | None], conv: str) -> Callable[[str, bool, bool], bool]:
    """-> refuse(real path, is_write, is_search): True when the guard must block it. `parent_of(job id)` is the job's parent chat from jobs.json."""
    own = dirs.chat(conv) if ChatDirs.run_chat_parts(conv) is not None else None  # a run chat's own folder, inside its job

    def refuse(real: str, write: bool, search: bool) -> bool:
        if write and _is_pin_file(dirs, own, real):
            return True
        if own is not None and _below(real, own) is not None:
            return False
        if search and _below(str(dirs.me / "jobs"), Path(real)) is not None and Path(real).is_dir():
            return True  # this search would walk into me/jobs
        mine = _below(real, dirs.me)
        if mine is not None and mine and mine[0].lower() == "jobs":
            tail = mine[1:]
            if write:
                return True
            if search:  # a search walks everything under its path: only a path that is itself rules.md or progress.md is safe
                return not (len(tail) == 2 and tail[1].lower() in EDITABLE)
            return len(tail) > 1 and not (len(tail) == 2 and tail[1].lower() in EDITABLE)
        theirs = _below(real, dirs.chats)
        if write and theirs is not None and len(theirs) >= 2 and theirs[1].lower() == "episodes":
            return True  # the saved episodes, ledgers and summary-tree nodes are written by the store only: a forged node would be trusted
        if theirs is not None and len(theirs) >= 2 and theirs[1].lower() == "jobs":
            tail = theirs[2:]
            if not write:
                return False
            return not (len(tail) == 2 and tail[1].lower() in EDITABLE and (parent_of(tail[0].lower()) or "").lower() == theirs[0].lower())
        return False

    return refuse
