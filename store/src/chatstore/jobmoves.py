"""Moving job folders when their chat or project is deleted (docs/plans/workspaces.md 6.5 and 6.6).

A job's folder is its durable home, so moving it is moving the job's notes and notebook. Every move here is a rename on one disk (atomic,
nothing is copied), a batch is all or nothing (a failure renames the ones already done back), and a destination that already exists is never
written into or replaced: the batch stops and says so. The job's record in jobs.json is not touched here; `JobFolders.find` finds a folder
wherever it is, so the scheduler keeps running a job from its new place.
"""

from __future__ import annotations

import os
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


def move_all(moves: list[tuple[Path, Path]]) -> None:
    """Rename each (source, destination); all or nothing. Raises JobMoveError, with everything back where it was, when one cannot move."""
    done: list[tuple[Path, Path]] = []
    try:
        for source, target in moves:
            if os.path.lexists(target):
                raise OSError(f"{target.name} is already in {target.parent}")
            target.parent.mkdir(parents=True, exist_ok=True)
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
        move_all(moves)
    except JobMoveError:
        return False
    return True


def projects_jobs(dirs: ChatDirs, ws: str) -> list[Path]:
    """The job folders held directly by this project (workspaces/<ws>/jobs/); never a link."""
    root = dirs.workspace(ws) / "jobs"
    return [p for p in sorted(root.iterdir()) if p.is_dir() and not p.is_symlink()] if root.is_dir() and not root.is_symlink() else []


def move_projects_jobs_to_me(dirs: ChatDirs, ws: str) -> int:
    """The project is being deleted: its jobs go to `me/jobs/`. All or nothing: JobMoveError, with nothing moved, when one cannot."""
    moves = [(p, dirs.me_jobs() / p.name) for p in projects_jobs(dirs, ws)]
    move_all(moves)
    return len(moves)
