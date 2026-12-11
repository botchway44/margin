"""What the model's file tools may NOT do inside the places the folder guard lets them into (`me/`, the chat's folder and its workspace's notes).

Scheduled jobs keep their folders there (`<chat folder>/jobs/<job>/`, `me/jobs/<job>/`), and a job folder holds things a chat's model
must never change or read freely: `job.json` (the approval signature and the fields a rebuild restores), the run records (tool results
that may be mail), the run notebook. So, for any path in a job zone:

  write   refused (`JOB.md` always: the store writes that index), except `rules.md`, `progress.md`, `notes.md` and anything below `work/` of a job whose PARENT (from jobs.json, which only the store writes) is the chat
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

  me      the model may write `me/rules.md` and `me/progress.md` and nothing else directly under `me/` (`history/`, `notes.md`, `notes.jsonl`, new files).
          Whether those two stay writable is an owner decision (plan 4.4 lists them as the person's, edited by the model as today).

  workspace  a workspace's own notes (`rules.md`, `progress.md`, `notes.md`, `notes/**`) are the model's to write, for its OWN workspace (the allowed list in
          chatdirs.py reaches no other). Everything else in a workspace folder is refused a write: `workspace.json`, `folders.json`, `WORKSPACE.md` (the store
          writes them: the grants in folders.json decide what the model may use without asking), `history/` (copies the store makes before a cut) and anything
          not named here. Names are compared Unicode-folded and case-folded.

  links   a regular file that has another hard link is refused a WRITE, wherever it sits in the data folder: a hard link has no path of its own to
          compare, so `work/x` that is the same file as `schedule/jobs.json` would otherwise pass as the chat's own file. The store never makes one. A READ
          of one is not refused (the pin files may be read, and a link to one is still that file); only the shell can make a hard link, and it can read
          anything (board C-166).

  history  the model's file tools never WRITE under a `.versions` folder (any spelling): those are the earlier versions of its work files, kept by the store
          (versions.py) before each write. Reads and searches are allowed, so the model can open version 1 of a file with the tools it has.

  layouts every rule above holds for a chat folder in a workspace (`workspaces/<ws>/chats/<chat>/`) and for one not moved yet (`chats/<chat>/`).

The shell is held to the write rule for every path it NAMES, but it is not fenced: a command such as `cd .. && echo > ...` reaches the
schedule folder (docs/SECURITY.md). The approval and deleted-job files live in the schedule folder, which is in no chat's allowed list, so the
model's FILE tools are blocked from them; that is all this guard claims.
"""

from __future__ import annotations

import os
import stat
import unicodedata
from collections.abc import Callable
from pathlib import Path

from .chatdirs import PIN_NAMES, WORKSPACE_NOTE_FILES, ChatDirs

EDITABLE = ("rules.md", "progress.md")
JOB_EDITABLE = (*EDITABLE, "notes.md")  # what a chat's model may write in the folder of a job that chat made (never for me/, whose notes.md is the store's)
CODE_WRITTEN = ("job.md",)  # JOB.md (jobindex.py): the store writes it; folded names, never writable by the model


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


def _fold(name: str) -> str:
    return unicodedata.normalize("NFD", name).casefold()


def _parts(real: str, base: Path) -> list[str] | None:
    """The components of `real` under `base`: the disk answers first; a path not made yet is judged by its spelling."""
    found = _below(real, base)
    return found if found is not None else _lexical(real, base)


def _zone(dirs: ChatDirs, real: str) -> tuple[str, list[str]] | None:
    """(chat id, the components below that chat's folder) when `real` is inside a chat folder: one in a workspace
    (`workspaces/<ws>/chats/<chat>/...`) or one not moved yet (`chats/<chat>/...`); None otherwise."""
    old = _parts(real, dirs.chats)
    if old:
        return old[0], old[1:]
    inner = _parts(real, dirs.workspaces)
    if inner and len(inner) >= 3 and _fold(inner[1]) == "chats":
        return inner[2], inner[3:]
    return None


def _hard_linked(real: str) -> bool:
    try:
        found = os.stat(real)
    except OSError:
        return False
    return stat.S_ISREG(found.st_mode) and found.st_nlink > 1


def _workspace_write_refused(dirs: ChatDirs, real: str) -> bool:
    """A write inside a workspace folder (not in one of its chats): only the notes files and `notes/**` may be written."""
    inner = _parts(real, dirs.workspaces)
    if not inner:
        return False
    tail = inner[1:]
    top = _fold(tail[0]) if tail else ""
    if len(tail) == 1 and top in WORKSPACE_NOTE_FILES:
        return False
    return top != "notes"


def _in_history(dirs: ChatDirs, real: str) -> bool:
    """Is `real` inside a `.versions` folder (the kept earlier versions of the model's work files, versions.py)? Any upper/lower-case or Unicode spelling
    of the name counts, and `real` has already been followed through every link."""
    inner = _parts(real, dirs.root)
    return inner is not None and any(_fold(part) == ".versions" for part in inner)


def _me_write_refused(mine: list[str]) -> bool:
    """A write inside `me/` (not `me/jobs/`, handled apart): only `rules.md` and `progress.md` are the model's. `history/`, `notes.md`, `notes.jsonl`,
    the `ME.md` view and any new file or folder are the store's (plan 4.4)."""
    return not (len(mine) == 1 and _fold(mine[0]) in EDITABLE)


def _is_pin_place(dirs: ChatDirs, own: Path | None, real: str) -> bool:
    """Is `real` at the top of a chat's folder, where pins.py writes (including the folder of a run opened as a chat)? A file the model
    made deeper, in `work/`, is its own."""
    folder = os.path.dirname(real)
    zone = _zone(dirs, folder)
    if zone is not None:
        tail = zone[1]
        return not tail or (len(tail) == 4 and _fold(tail[0]) == "jobs" and _fold(tail[2]) == "runs")
    if _parts(folder, dirs.chats) is not None or _parts(folder, dirs.workspaces) is not None:
        return False  # a folder above the chat folders holds no pin files
    job = _below(folder, dirs.me)
    if job is not None:
        return len(job) == 4 and _fold(job[0]) == "jobs" and _fold(job[2]) == "runs"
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
        if write and (_hard_linked(real) or _is_pin_file(dirs, own, real) or _in_history(dirs, real)):
            return True
        if own is not None and _below(real, own) is not None:
            return False
        if search and _below(str(dirs.me / "jobs"), Path(real)) is not None and Path(real).is_dir():
            return True  # this search would walk into me/jobs
        mine = _below(real, dirs.me)
        if mine is not None and mine and _fold(mine[0]) == "jobs":
            tail = mine[1:]
            if write:
                return True  # nothing under me/jobs is writable from a chat (JOB.md included)
            if search:  # a search walks everything under its path: only a path that is itself rules.md or progress.md is safe
                return not (len(tail) == 2 and _fold(tail[1]) in EDITABLE)
            return len(tail) > 1 and not (len(tail) == 2 and _fold(tail[1]) in EDITABLE)
        if write and mine is not None and _me_write_refused(mine):
            return True
        zone = _zone(dirs, real)
        if zone is not None:
            chat, tail = zone
            if write and tail and _fold(tail[0]) == "episodes":
                return True  # the saved episodes, ledgers and summary-tree nodes are written by the store only: a forged node would be trusted
            if tail and _fold(tail[0]) == "jobs":
                sub = tail[1:]
                if not write:
                    return False
                if own is not None:
                    return True  # a run opened as a chat writes only in its own folder (checked above), never in a job's
                if sub and _fold(sub[-1]) in CODE_WRITTEN:
                    return True  # JOB.md is the code's index, at any depth of a job folder
                mine = (parent_of(sub[0].lower()) or "").lower() == chat.lower()  # jobs.json (only the store writes it) says this chat made the job
                made = os.path.isdir(Path(real).parents[len(sub) - 2])  # the store made the job's folder: a chat never creates one
                if len(sub) >= 3 and _fold(sub[1]) == "work":
                    return not (mine and made)  # the job's own work/ at any depth (kept before each write by version_hook; `.versions` is refused above)
                return not (len(sub) == 2 and _fold(sub[1]) in JOB_EDITABLE and mine and made)
            return False
        return write and _workspace_write_refused(dirs, real)

    return refuse
