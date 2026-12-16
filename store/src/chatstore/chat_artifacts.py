"""The Files view of one chat: what THIS chat made, and (when it is in a project) what the project's other chats made.

    GET /api/artifacts?chat=<id>          {files, project: {id, name, files} | null}      (without `chat`: the whole sandbox, artifacts.py: the "All files" switch)
    GET /api/artifacts/file?path=@chat/<id>/<rel>                                          one such file's bytes

A chat's files are the ones in its own folder: `work/` (where the model works and the browser saves downloads) and any older file at the top of the
folder. The app's own names there (rules.md, notebook, episodes, pins, jobs ...: chatdirs.OWN_NAMES, files_page._top_ok) are never files. Each row's
`path` is `@chat/<id>/<rel>` (what the file tab keeps; an old tab with a plain path still means the sandbox) and `rel` is the path inside the chat's
folder, which is what the person sees. A project's group is the project's OTHER chats' files, newest first, each row naming its chat.

The scoping is a display filter, not a permission: `@chat/<any chat id>/...` opens that chat's own files (the store is local and trusts its owner).

Opening is a fence of its own, because a file is read by name: the name is split and checked first (versions.parts_of: no empty, `.` or `..` piece, no
control character, capped length and depth; no hidden piece; the first piece must be a name `top_ok` allows), then the file is reached piece by piece
from the chat's folder with O_NOFOLLOW (a link anywhere on the way is refused), and the OPEN file is checked (a plain file, one hard link, the size
cap) and read: nothing is checked on a path and read later.
"""

from __future__ import annotations

import os
import stat
from pathlib import Path

from . import artifacts
from .artifacts import ArtifactError
from .chatdirs import SAFE_ID, ChatDirs, check_id
from .files_page import _chat_folder, _top_ok
from .versions import VersionError, parts_of
from .workspace_ops import WorkspaceOps

PREFIX = "@chat/"
MAX_PROJECT_CHATS = 40
_NO = "that is not a file of this chat"


def top_ok(name: str) -> bool:
    """A name at the top of a chat folder that is a file or folder the chat made: `work`, or anything that is not one of the app's own names."""
    return name == "work" or _top_ok(name)


def encode(conv: str, rel: str) -> str:
    return f"{PREFIX}{conv}/{rel}"


def split(path: str) -> tuple[str, str] | None:
    """(chat id, path inside the chat's folder) for an `@chat/<id>/<rel>` path, else None (a plain path means the sandbox)."""
    if not path.startswith(PREFIX):
        return None
    conv, _, rel = path[len(PREFIX):].partition("/")
    return (conv, rel) if SAFE_ID.fullmatch(conv) and rel else None


def folder(dirs: ChatDirs, conv: str) -> Path | None:
    """The chat's folder when it is really there (a link, or a chat that has made nothing yet, is no folder). Makes nothing."""
    try:
        return _chat_folder(dirs, check_id(conv))
    except ValueError:
        return None


def chat_rows(dirs: ChatDirs, conv: str) -> list[dict[str, object]]:
    root = folder(dirs, conv)
    if root is None:
        return []
    return [{**row, "rel": row["path"], "path": encode(conv, str(row["path"]))} for row in artifacts.listing(root, top_ok)]


def project_rows(dirs: ChatDirs, chats: list[tuple[str, str]]) -> list[dict[str, object]]:
    """The files of the project's other chats ([(chat id, chat name)], the most recently used first; at most MAX_PROJECT_CHATS are read): newest
    first, each row naming its chat. Only the rows that are kept are read for a preview."""
    found: list[tuple[float, Path, int, Path, str, str]] = []
    for conv, name in chats[:MAX_PROJECT_CHATS]:
        root = folder(dirs, conv)
        if root is not None:
            found += [(mtime, path, size, root, conv, name) for mtime, path, size in artifacts.scan(root, top_ok)]
    found.sort(key=lambda item: item[0], reverse=True)
    rows: list[dict[str, object]] = []
    for mtime, path, size, root, conv, name in found[: artifacts.MAX_FILES]:
        row = artifacts.row(root, mtime, path, size)
        rows.append({**row, "rel": row["path"], "path": encode(conv, str(row["path"])), "chatId": conv, "chatName": name})
    return rows


def _read(root: Path, parts: list[str]) -> bytes:
    """The file's bytes, reached from the open folder one piece at a time without following a link; checked on the open file."""
    flags = os.O_RDONLY | os.O_NOFOLLOW | getattr(os, "O_CLOEXEC", 0)
    opened: list[int] = [os.open(root, flags | os.O_DIRECTORY)]
    try:
        for part in parts[:-1]:
            opened.append(os.open(part, flags | os.O_DIRECTORY, dir_fd=opened[-1]))
        fd = os.open(parts[-1], flags | os.O_NONBLOCK, dir_fd=opened[-1])
        opened.append(fd)
        info = os.fstat(fd)
        if not stat.S_ISREG(info.st_mode):
            raise ArtifactError("no such file")
        if info.st_nlink > 1:
            raise ArtifactError("that file is linked from another place")
        if info.st_size > artifacts.MAX_SERVE:
            raise ArtifactError("that file is over 10 MB")
        with os.fdopen(os.dup(fd), "rb") as handle:
            return handle.read(artifacts.MAX_SERVE + 1)[: artifacts.MAX_SERVE]
    except OSError as error:  # a link (ELOOP), a missing piece, a name too long for the disk: all "no such file"
        raise ArtifactError("no such file") from error
    finally:
        for fd in opened:
            os.close(fd)


def open_file(dirs: ChatDirs, path: str) -> tuple[bytes, str]:
    """One file of a chat's folder: refuses anything that is not a plain file of that chat's own."""
    found = split(path)
    root = folder(dirs, found[0]) if found else None
    if found is None or root is None:
        raise ArtifactError("no such file")
    try:
        parts = parts_of(found[1])
    except VersionError as error:
        raise ArtifactError(_NO) from error
    if any(part.startswith(".") for part in parts) or not top_ok(parts[0]):
        raise ArtifactError(_NO)
    return _read(root, parts), artifacts.content_type_of(parts[-1])


def answer(dirs: ChatDirs | None, ops: WorkspaceOps | None, conv: str) -> tuple[int, dict[str, object]]:
    """GET /api/artifacts?chat=<id>. A bad id is a 400; a chat that has made nothing is just an empty list."""
    try:
        check_id(conv)
    except ValueError:
        return 400, {"error": "That is not a chat."}
    if dirs is None:
        return 200, {"files": [], "project": None}
    project: dict[str, object] | None = None
    found = ops.of_chat(conv) if ops is not None else None
    if ops is not None and found is not None and found["project"] is True:
        others = sorted((c for c in ops._chats(str(found["id"])) if c["id"] != conv), key=lambda c: -int(c.get("lastModified") or 0))
        project = {"id": found["id"], "name": found["name"], "files": project_rows(dirs, [(str(c["id"]), str(c.get("name") or "")) for c in others])}
    return 200, {"files": chat_rows(dirs, conv), "project": project}
