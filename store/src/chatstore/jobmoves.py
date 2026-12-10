"""Moving job folders when their chat or project is deleted (docs/plans/workspaces.md 6.5 and 6.6).

A job's folder is its durable home, so moving it is moving the job's notes and notebook. Every move here is a rename on one disk (atomic,
nothing is copied), a batch is all or nothing (a failure renames the ones already done back), and a destination that already exists is never
written into or replaced: the batch stops and says so. The job's record in jobs.json is not touched here; `JobFolders.find` finds a folder
wherever it is, so the scheduler keeps running a job from its new place.
"""

from __future__ import annotations

import json
import os
import tempfile
import uuid
from collections.abc import Callable
from pathlib import Path

from . import sourcelog
from .chatdirs import ChatDirs


class JobMoveError(OSError):
    """A batch of job folders could not all be moved; every one that was moved has been put back."""


def project_of(dirs: ChatDirs, folder: Path) -> str | None:
    """The workspace id when `folder` is a job folder inside a chat of a workspace (workspaces/<ws>/chats/<chat>/jobs/<job>), else None."""
    try:
        parts = folder.relative_to(dirs.workspaces).parts
    except ValueError:
        return None
    return parts[0] if len(parts) == 5 and parts[1] == "chats" and parts[3] == "jobs" else None


def held_by_project(dirs: ChatDirs, folder: Path) -> str | None:
    """The workspace id when `folder` is a job folder directly in a workspace's `jobs/` (workspaces/<ws>/jobs/<job>), else None."""
    try:
        parts = folder.relative_to(dirs.workspaces).parts
    except ValueError:
        return None
    return parts[0] if len(parts) == 3 and parts[1] == "jobs" else None


def no_link(dirs: ChatDirs, path: Path) -> bool:
    """No link anywhere between the data folder and this path (the same test `JobFolders._clean` makes): a link could send a folder outside the data folder."""
    root = dirs.root
    return not any(p.is_symlink() for p in (path, *path.parents) if p == root or root in p.parents)


def move_all(dirs: ChatDirs, moves: list[tuple[Path, Path]]) -> None:
    """Rename each (source, destination); all or nothing. Raises JobMoveError, with everything back where it was, when one cannot move: a link on
    either path, a destination that exists, or a rename that fails. A rename onto a destination that appeared in the meantime is refused by the
    system for a non-empty folder; an EMPTY folder that appeared in that gap could be replaced by it (it holds nothing, so nothing is lost)."""
    done: list[tuple[Path, Path]] = []
    try:
        for source, target in moves:
            if not no_link(dirs, source) or not no_link(dirs, target):
                raise OSError(f"{target.name}: a link is on the path")
            if os.path.lexists(target):
                raise OSError(f"{target.name} is already in {target.parent}")
            target.parent.mkdir(parents=True, exist_ok=True)
            if not no_link(dirs, target.parent):
                raise OSError(f"{target.name}: a link is on the path")
            os.rename(source, target)  # one disk: atomic
            done.append((source, target))
    except OSError as error:
        stuck = 0
        for source, target in reversed(done):
            try:
                os.rename(target, source)
            except OSError:
                stuck += 1  # still whole at its new place: never deleted, and found from there
        sourcelog.write("scheduler", "job.move_failed", jobs=len(moves), moved_back=len(done) - stuck, stuck=stuck, error=type(error).__name__)
        raise JobMoveError(str(error)) from error


def move_for_deleted_chats(dirs: ChatDirs, job_ids: list[str], keeps: Callable[[str], bool]) -> bool:
    """The chats of these jobs are gone: each folder goes to its project's `jobs/` when the project still holds something (`keeps(ws)`), else to
    `me/jobs/`. All or nothing: False (nothing moved, nothing lost) when a destination is taken or a rename fails. A folder already in a project's
    `jobs/` or in `me/jobs/` stays."""
    moves: list[tuple[Path, Path]] = []
    for job_id in job_ids:
        copies = [root / job_id for root in dirs.job_roots() if (root / job_id).is_dir()]
        if len(copies) > 1:  # the same job in two folders: which is the job's is not for the store to guess, so nothing moves
            sourcelog.write("scheduler", "job.move_failed", jobs=len(job_ids), error="job in two folders")
            return False
        found = copies[0] if copies else None
        if found is None or held_by_project(dirs, found) is not None or found.parent == dirs.me_jobs():
            continue
        ws = project_of(dirs, found)
        moves.append((found, (dirs.workspace(ws) / "jobs" if ws is not None and keeps(ws) else dirs.me_jobs()) / job_id))
    try:
        move_all(dirs, moves)
    except JobMoveError:
        return False
    return True


def projects_jobs(dirs: ChatDirs, ws: str) -> list[Path]:
    """The job folders held directly by this project (workspaces/<ws>/jobs/); never a link."""
    root = dirs.workspace(ws) / "jobs"
    return [p for p in sorted(root.iterdir()) if p.is_dir() and not p.is_symlink()] if root.is_dir() and not root.is_symlink() else []


def move_projects_jobs_to_me(dirs: ChatDirs, ws: str) -> int:
    """The project is being deleted: its jobs go to `me/jobs/`. All or nothing: JobMoveError, with nothing moved, when one cannot."""
    return move_to_me(dirs, projects_jobs(dirs, ws))


def move_to_me(dirs: ChatDirs, folders: list[Path]) -> int:
    """Job folders go to `me/jobs/`, all or nothing (JobMoveError, nothing moved, when one cannot)."""
    move_all(dirs, [(p, dirs.me_jobs() / p.name) for p in folders])
    return len(folders)


def leftover_jobs(dirs: ChatDirs, ws: str, keep: set[str]) -> list[Path]:
    """Job folders inside chat folders of this workspace whose chat is not in `keep` (a deleted chat's leftover folder): they are live jobs and
    must never go to trash with the project."""
    held, found = dirs.workspace_chats(ws), []
    if held.is_dir() and not held.is_symlink():
        for chat in sorted(held.iterdir()):
            root = chat / "jobs"
            if chat.name not in keep and chat.is_dir() and not chat.is_symlink() and root.is_dir() and not root.is_symlink():
                found += [p for p in sorted(root.iterdir()) if p.is_dir() and not p.is_symlink()]
    return found


# ---- the record of a chat delete that has not finished moving its jobs ---------------------------------------

def _journal(dirs: ChatDirs) -> Path:
    return dirs.job_detach_journal


def record_intent(dirs: ChatDirs, chats: list[str]) -> str:
    """Write down, BEFORE the chats are deleted, which chats' jobs must be detached. Returns the id for `record_done`."""
    entry_id = uuid.uuid4().hex
    _append(dirs, {"op": "intent", "id": entry_id, "chats": chats})
    return entry_id


def record_done(dirs: ChatDirs, entry_id: str) -> None:
    _append(dirs, {"op": "done", "id": entry_id})


def _append(dirs: ChatDirs, entry: dict) -> None:
    """One journal line, flushed to disk. A torn last line (a crash mid-write, no newline) is ended first, so it cannot swallow this entry."""
    path = _journal(dirs)
    path.parent.mkdir(parents=True, exist_ok=True)
    with open(path, "a+b") as handle:
        size = handle.seek(0, os.SEEK_END)
        torn = size > 0 and (handle.seek(size - 1) or handle.read(1)) != b"\n"
        handle.seek(0, os.SEEK_END)
        handle.write((b"\n" if torn else b"") + json.dumps(entry).encode() + b"\n")
        handle.flush()
        os.fsync(handle.fileno())


def compact(dirs: ChatDirs) -> None:
    """Rewrite the journal with only the open intents (atomic: a temp file in the same folder, then a rename), so it does not grow for ever."""
    path = _journal(dirs)
    if not path.is_file():
        return
    keep = [json.dumps({"op": "intent", "id": entry_id, "chats": chats}) + "\n" for entry_id, chats in open_intents(dirs)]
    handle, name = tempfile.mkstemp(dir=path.parent, prefix=".job-detach-", suffix=".tmp")
    try:
        with os.fdopen(handle, "w", encoding="utf-8") as out:
            out.writelines(keep)
            out.flush()
            os.fsync(out.fileno())
        os.replace(name, path)
    except OSError:
        Path(name).unlink(missing_ok=True)


def open_intents(dirs: ChatDirs) -> list[tuple[str, list[str]]]:
    """(id, chats) of every recorded chat delete with no `done` line."""
    try:
        lines = _journal(dirs).read_text(encoding="utf-8").splitlines()
    except OSError:
        return []
    open_: dict[str, list[str]] = {}
    for line in lines:
        try:
            entry = json.loads(line)
        except json.JSONDecodeError:
            continue
        if not isinstance(entry, dict) or not isinstance(entry.get("id"), str):
            continue
        if entry.get("op") == "intent" and isinstance(entry.get("chats"), list):
            open_[entry["id"]] = [c for c in entry["chats"] if isinstance(c, str)]
        elif entry.get("op") == "done":
            open_.pop(entry["id"], None)
    return list(open_.items())
