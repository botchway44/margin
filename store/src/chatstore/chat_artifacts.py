"""The Files view of one chat: what THIS chat made, and (when it is in a project) what the project's other chats made.

    GET /api/artifacts?chat=<id>          {files, project: {id, name, files} | null}      (without `chat`: the whole sandbox, artifacts.py: the "All files" switch)
    GET /api/artifacts/file?path=@chat/<id>/<rel>                                          one such file's bytes (artifacts.open_file under the chat's folder)

A chat's files are the ones in its own folder: `work/` (where the model works and the browser saves downloads) and any older file at the top of the
folder. The app's own names there (rules.md, notebook, episodes, pins, jobs ...: chatdirs.OWN_NAMES) are never files. The fence is artifacts.py's:
no link is followed, hidden names are skipped, a file with a second hard link is skipped, a path that leaves the folder is refused. Each row's `path`
is `@chat/<id>/<rel>` (what the file tab keeps and the file route takes: an old tab with a plain path still means the sandbox) and `rel` is the
path inside the chat's folder, which is what the person sees. A project's group is made of the project's OTHER chats' files, newest first, each row naming its chat.
"""

from __future__ import annotations

from pathlib import Path

from . import artifacts
from .artifacts import ArtifactError
from .chatdirs import OWN_NAMES, SAFE_ID, ChatDirs, check_id
from .jobguard import _fold
from .workspace_ops import WorkspaceOps

PREFIX = "@chat/"
_OWN = frozenset(_fold(n) for n in OWN_NAMES)
MAX_PROJECT_CHATS = 40


def top_ok(name: str) -> bool:
    """A name at the top of a chat folder that is a file or folder the chat made: `work`, or anything that is not one of the app's own names."""
    return name == "work" or (_fold(name) not in _OWN and not name.lower().startswith("pins."))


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
        path = dirs.chat(check_id(conv))
        return path if path.is_dir() and not path.is_symlink() else None
    except (OSError, ValueError):
        return None


def chat_rows(dirs: ChatDirs, conv: str) -> list[dict[str, object]]:
    root = folder(dirs, conv)
    if root is None:
        return []
    rows = artifacts.listing(root, top_ok)
    return [{**row, "rel": row["path"], "path": encode(conv, str(row["path"]))} for row in rows]


def project_rows(dirs: ChatDirs, chats: list[tuple[str, str]]) -> list[dict[str, object]]:
    """The files of the project's other chats: [(chat id, chat name)], newest first, with the chat's name on each row."""
    rows: list[dict[str, object]] = []
    for conv, name in chats[:MAX_PROJECT_CHATS]:
        rows += [{**row, "chatId": conv, "chatName": name} for row in chat_rows(dirs, conv)]
    rows.sort(key=lambda r: -float(str(r["modified"])))
    return rows[: artifacts.MAX_FILES]


def open_file(dirs: ChatDirs, path: str) -> tuple[bytes, str]:
    """One file of a chat's folder, under the same fence as the sandbox's: refuses anything that is not a chat's own file."""
    found = split(path)
    root = folder(dirs, found[0]) if found else None
    if found is None or root is None:
        raise ArtifactError("no such file")
    if not top_ok(found[1].split("/", 1)[0]):
        raise ArtifactError("that is not a file of this chat")
    return artifacts.open_file(root, found[1])


def answer(dirs: ChatDirs | None, ops: WorkspaceOps | None, conv: str) -> tuple[int, dict[str, object]]:
    """GET /api/artifacts?chat=<id>. A bad id is a 400; a chat that has made nothing is just an empty list."""
    if dirs is None:
        return 200, {"files": [], "project": None}
    try:
        check_id(conv)
    except ValueError:
        return 400, {"error": "That is not a chat."}
    project: dict[str, object] | None = None
    found = ops.of_chat(conv) if ops is not None else None
    if ops is not None and found is not None and found["project"] is True:
        others = [(str(c["id"]), str(c.get("name") or "")) for c in ops._chats(str(found["id"])) if c["id"] != conv]
        others.sort(key=lambda c: c[1].lower())
        project = {"id": found["id"], "name": found["name"], "files": project_rows(dirs, others)}
    return 200, {"files": chat_rows(dirs, conv), "project": project}
