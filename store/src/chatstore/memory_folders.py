"""The folders a chat works in, described for the model (docs/plans/workspaces.md section 5). Replaces the app-wide "opened folder": a chat is
told about the folders attached to ITS OWN workspace (`folders.json`) and about its own `cwd`, and about nothing else.

    attached folder at `always`  its path, the two-level map and its AGENTS.md / CLAUDE.md / README.md (workspace.py), as the opened folder always had
    attached folder at `ask`     its path only: attaching gives no access by itself (owner Q5), and describing a folder is reading it, so nothing inside is listed
    the chat's own `cwd`         described like an `always` folder when it is an outside folder that is not attached: the person chose it for this chat

One cap, FOLDER_DESCRIPTION_MAX_CHARS, holds all of them together: the first folder first, every later folder at least its path line. A folder that is
gone, is the whole disk or the home folder, or is, is inside or contains the data folder is never described. Nothing here reads the folder notes of the
old app-wide place (`workspaces/<name>-<hash>/NOTES.md`): those were keyed by folder, not by workspace, so two projects on one folder shared them.
"""

from __future__ import annotations

import os
from dataclasses import dataclass
from pathlib import Path

from .chatdirs import BadChatId, ChatDirs
from .folderguard import contained
from .gitbranch import git_branch
from .limits import FOLDER_DESCRIPTION_MAX_CHARS
from .textunits import utf16_len
from .workspace import CUT_MARKER, describe_parts
from .workspaces import Workspaces


@dataclass(frozen=True)
class ChatFolder:
    """One folder a chat is told about: where it is, what the project calls it, and whether its contents may be described (`always`)."""

    path: Path
    label: str
    access: str
    attached: bool  # False for the chat's own `cwd` that no workspace has attached


def usable(path: str, dirs: ChatDirs, home: Path | None) -> Path | None:
    """The real folder, or None when it must not be described: not an absolute path, not a folder, the whole disk, the home folder, or the data folder
    itself, inside it, or holding it."""
    if not path.startswith("/") or "\x00" in path:
        return None
    real = os.path.realpath(path)
    if real == "/" or not os.path.isdir(real) or contained(real, dirs.root) or contained(dirs.root, real):
        return None
    if home is not None and os.path.realpath(home) == real:
        return None
    return Path(real)


def chat_folders(dirs: ChatDirs, conv: str | None, cwd: str | None = None, home: Path | None = None) -> list[ChatFolder]:
    """The attached folders of the chat's workspace in the order they were attached, then the chat's own `cwd` if it is an outside folder nobody attached.
    A chat with no workspace has only its `cwd`."""
    found: list[ChatFolder] = []
    seen: set[str] = set()
    try:
        ws = dirs.workspace_of(conv) if conv is not None else None
    except BadChatId:
        return []
    for item in Workspaces(dirs, home).folders(ws) if ws is not None else []:
        real = usable(item.path, dirs, home)
        if real is not None and str(real) not in seen:
            seen.add(str(real))
            found.append(ChatFolder(real, item.label, item.access, True))
    if cwd:
        real = usable(cwd, dirs, home)
        if real is not None and str(real) not in seen:
            found.append(ChatFolder(real, real.name or "folder", "always", False))
    return found


def _path_line(folder: ChatFolder) -> str:
    return f"## Attached folder: {folder.label}\n\n{folder.path}"


def _ask_text(folder: ChatFolder) -> str:
    return (
        f"{_path_line(folder)}\n"
        "This folder is attached to the project. Margin asks the person before the file tools use it, so what is inside it is not listed here."
    )


def describe_folders(folders: list[ChatFolder], limit: int = FOLDER_DESCRIPTION_MAX_CHARS) -> tuple[str, list[dict[str, object]]]:
    """-> (the text for the system message, one entry per folder). {scope: "folder", folder: label, path, access, start, end, cut, branch}; start and end are
    UTF-16 offsets into the text, the entries cover it in order with one blank line between folders. The first folder takes what the others' path lines
    leave of `limit`; a later folder that does not fit is cut to its path line, so every folder is at least named."""
    texts: list[tuple[ChatFolder, str, bool, list[str]]] = []
    for index, folder in enumerate(folders):
        reserve = sum(len(_path_line(later)) + 2 for later in folders[index + 1 :])
        used = sum(len(text) + 2 for _, text, _, _ in texts)
        room = limit - used - reserve
        guides: list[str] = []
        if folder.access != "always":
            text, cut = _ask_text(folder), False
            if len(text) > room:
                text, cut = _path_line(folder), True
        else:
            fits = room > len(_path_line(folder)) + len(CUT_MARKER)
            described, pieces = describe_parts(folder.path, None, room, folder.label if folder.attached else None) if fits else ("", [])
            text, cut = (described, CUT_MARKER in described) if described else (_path_line(folder), True)
            guides = [str(p["file"]) for p in pieces if p.get("path")]  # the project's own AGENTS.md / CLAUDE.md / README.md the description took in
        texts.append((folder, text, cut, guides))
    joined = ""
    entries: list[dict[str, object]] = []
    for folder, text, cut, guides in texts:
        start = utf16_len(joined) + (2 if joined else 0)
        joined += ("\n\n" if joined else "") + text
        entries.append({"scope": "folder", "folder": folder.label, "path": str(folder.path), "access": folder.access, "attached": folder.attached,
                        "start": start, "end": utf16_len(joined), "cut": cut, "guides": guides, "branch": git_branch(folder.path) if folder.access == "always" else None})
    return joined, entries
