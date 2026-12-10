"""Where a chat's notes come from, by scope (docs/plans/workspaces.md sections 4 and 5): `me/` (the person), the chat's WORKSPACE, and the chat itself.

    implicit workspace   no notes of its own: the chat gets me/ and its own folder, exactly as before workspaces existed
    project              the workspace's rules.md, progress.md, notes.md, then `notes/<label>.md` of each attached folder (what is true of that folder only)

A project is a workspace the person pressed "Make this a project" on, or one that has a folder attached. Only the chat's OWN workspace is ever looked at: the
folder comes from the conversation's `workspaceId` through ChatDirs, never from a name the caller sends, so no request can ask for another workspace.
A notes file is read only if it is a plain file whose real place is inside the folder it belongs to: a link to another chat's or workspace's notes reads as nothing.
"""

from __future__ import annotations

import os
import re
from dataclasses import dataclass
from pathlib import Path

from .chatdirs import BadChatId, ChatDirs
from .jobfolders import JobFolders
from .workspaces import Workspaces

LABEL = re.compile(r"[A-Za-z0-9_][A-Za-z0-9._ -]{0,59}")  # what `folder_label` makes; anything else in a hand-edited folders.json is not a file name


@dataclass(frozen=True)
class Placement:
    """The chat's workspace as the loader needs it. `directory` is None for a chat with no workspace (or a run chat of a job with no project)."""

    ws: str | None
    directory: Path | None
    project: bool
    labels: tuple[str, ...]  # attached folders' labels, in the order they were attached


NONE = Placement(None, None, False, ())


def placement(dirs: ChatDirs, conv: str | None) -> Placement:
    if conv is None:
        return NONE
    try:
        ws = dirs.workspace_of(conv)
    except BadChatId:
        return NONE
    if ws is None:
        return NONE
    spaces = Workspaces(dirs)
    record = spaces.read(ws)
    if record is None:
        return NONE
    labels = tuple(f.label for f in spaces.folders(ws) if LABEL.fullmatch(f.label) and ".." not in f.label)
    return Placement(ws, dirs.workspace(ws), record.project or bool(labels), labels)


def inside(path: Path, folder: Path) -> bool:
    """Is `path` a plain file (not a link) whose real place is inside `folder`'s real place?"""
    try:
        if path.is_symlink() or not path.is_file():
            return False
        return os.path.realpath(path).startswith(os.path.realpath(folder).rstrip("/") + "/")
    except OSError:
        return False


def workspace_names(place: Placement) -> list[str]:
    """The files read from a project's workspace folder, in order: its three notes files, then one per attached folder."""
    return ["rules.md", "progress.md", "notes.md"] + [f"notes/{label}.md" for label in place.labels]


def job_origin(dirs: ChatDirs, job_folder: Path) -> tuple[str | None, str | None]:
    """-> (the chat the job was made in, the workspace it belongs to), read from WHERE its folder is (a place only the store makes), never from job.json,
    which a chat's model can edit. `workspaces/<ws>/chats/<chat>/jobs/<job>`, the old `chats/<chat>/jobs/<job>`, `workspaces/<ws>/jobs/<job>` (its chat
    was deleted) and `me/jobs/<job>` are the four places."""
    holder = job_folder.parent.parent  # the chat's folder, or the workspace's, or me/
    above = holder.parent
    if above == dirs.chats:
        return holder.name, dirs.workspace_of(holder.name)
    if above.name == "chats" and above.parent.parent == dirs.workspaces:
        return holder.name, above.parent.name
    if above == dirs.workspaces:
        return None, holder.name
    return None, None


def job_notes(dirs: ChatDirs, job_id: str) -> list[tuple[str, Path]]:
    """-> [(label, file)] of what a run opened as a chat reads besides me/ and its own folder: the project's rules.md and progress.md, the rules and
    progress of the chat that made the job, and the job's own. Never the parent's notes, notebook or episodes."""
    found = JobFolders(dirs).find(job_id)
    if found is None:
        return []
    parent, ws = job_origin(dirs, found)
    sources: list[tuple[str, Path]] = []
    if ws is not None and Workspaces(dirs).exists(ws) and ws != "me":
        sources.append(("workspace", dirs.workspace(ws)))
    if parent is not None:
        sources.append(("parent", dirs.chat(parent)))
    sources.append(("job", found))
    return [(label, folder / name) for label, folder in sources for name in ("rules.md", "progress.md")]
