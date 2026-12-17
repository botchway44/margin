"""Where a chat's file or folder is on this machine, for the desktop app's "Show in Finder" (and for nobody else).

    POST /api/artifacts/reveal {chat, path}  ->  {path, kind: file|dir, chatRoot}

ONLY the desktop app's pairing token (x-bridge-token) is answered: a web page, a tab or the model holds at most the page token, and gets 403, so none of
them can turn a name into a machine path. The app sends the chat's id and a path RELATIVE to the chat's folder, never an absolute path; only the store
knows where a chat's folder is (a run chat lives under jobs/<job>/runs/<run>), so only the store answers.

The fence is the one opening a file and listing a folder run (chat_artifacts.checked_parts: no empty, `.` or `..` piece, no control character, capped
length and depth, no hidden piece, no history or bookkeeping name, the first piece a name `top_ok` allows, private names in any case and Unicode form
refused), and the entry is reached from the chat's folder piece by piece with O_NOFOLLOW, so a link anywhere on the way (a linked folder included) is
refused. The OPEN entry is checked with fstat: a folder, or a plain file with one hard link; a FIFO, a device or a hard-linked file is refused. Nothing
is opened for reading and nothing is made. The answer is the real path of the chat's folder joined with the checked pieces; the desktop app checks it
again before it reveals it (desktop/reveal.js), together with `chatRoot` (this chat's real folder), so the app can require the answer to sit under THIS chat's folder, and it only ever REVEALS the item (selects it in Finder), never opens it.
"""

from __future__ import annotations

import os
import stat
from pathlib import Path

from .artifacts import ArtifactError
from .chat_artifacts import checked_parts, folder
from .chat_dir import clean_name
from .chatdirs import ChatDirs, check_id

MAX_BODY = 4096
TOO_BIG = "That request is too big."


def length_problem(length: str | None) -> tuple[int, dict[str, object]] | None:
    """The answer to send for a declared content-length the route will not read: 400 when it is not a plain ASCII number, 413 above MAX_BODY, else None.
    Decided before a byte is read."""
    if not length:
        return None
    if not (length.isascii() and length.isdigit()):
        return 400, {"error": "content-length must be a number"}
    return (413, {"error": TOO_BIG}) if int(length) > MAX_BODY else None


_FLAGS = os.O_RDONLY | os.O_NOFOLLOW | getattr(os, "O_CLOEXEC", 0)
_GONE = "That file is not there any more."


def _kind_of_open(root: Path, parts: list[str]) -> str:
    """'file' or 'dir' for `root/<parts>`, reached piece by piece without following a link and judged on the OPEN entry. OSError when it is not
    there, is a link on the way, or is not a folder or a plain one-link file."""
    opened: list[int] = []
    try:
        opened.append(os.open(root, _FLAGS | os.O_DIRECTORY))
        for part in parts[:-1]:
            opened.append(os.open(part, _FLAGS | os.O_DIRECTORY, dir_fd=opened[-1]))
        opened.append(os.open(parts[-1], _FLAGS | os.O_NONBLOCK, dir_fd=opened[-1]))
        info = os.fstat(opened[-1])
        if stat.S_ISDIR(info.st_mode):
            return "dir"
        if stat.S_ISREG(info.st_mode) and info.st_nlink <= 1:
            return "file"
        raise OSError("not a folder or a plain file")
    finally:
        for fd in opened:
            os.close(fd)


def post(dirs: ChatDirs | None, body: dict[str, object], desktop: bool) -> tuple[int, dict[str, object]]:
    """POST /api/artifacts/reveal. 403 unless the desktop app's pairing token came with it; a bad id or a name the fence refuses is a 400; a missing
    chat, file or folder, or a link, is a 404. Never a 500."""
    if not desktop:
        return 403, {"error": "this needs the desktop app's pairing token"}
    conv, rel = body.get("chat"), body.get("path")
    if not isinstance(conv, str) or not isinstance(rel, str) or not rel:
        return 400, {"error": "say the chat and the path inside it"}
    try:
        check_id(conv)
        parts = checked_parts(rel)
    except (ValueError, ArtifactError):
        return 400, {"error": "That is not a file of this chat."}
    if not all(clean_name(part) for part in parts):
        return 400, {"error": "That is not a file of this chat."}
    root = folder(dirs, conv) if dirs is not None else None
    if root is None:
        return 404, {"error": _GONE}
    try:
        kind = _kind_of_open(root, parts)
        real = os.path.realpath(root)
    except OSError:
        return 404, {"error": _GONE}
    return 200, {"path": os.path.join(real, *parts), "kind": kind, "chatRoot": real}
