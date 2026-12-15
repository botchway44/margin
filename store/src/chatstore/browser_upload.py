"""Which file a page may be given: `browser_upload` hands a file of the chat's work folder to a file box in the app browser (C-389).

    POST /api/chats/<chat>/browser-upload {file}  ->  {ok, path, ino, size, name} or {ok: false, refused}   needs the page token (server.py checks it)

The fence is always on, whatever the person allowed in the signed-in browser: a local file leaves the computer, so only a plain file that really sits inside this chat's
work folder can go. `file` is a path inside that folder (or the folder's own absolute path). Refused: `..`, a link anywhere on the way (or at the end), a file that has
another hard link, a name that starts with a dot (the downloads' `.sources.jsonl`, `.git`), the folders `cache` and `browser-downloads`, the chat's own record files when
the chat works in its own folder (CHAT.md, notebook, ...), and anything over MAX_BYTES. The reply gives the desktop what it must find again just before it attaches the file:
the real path, the inode and the size.
"""

from __future__ import annotations

import json
import os
from pathlib import Path

from .chatdirs import OWN_NAMES, BadChatId, ChatDirs, check_id

MAX_BYTES = 25 * 1024 * 1024
MAX_BODY = 4000
SKIP_FOLDERS = frozenset({"cache", "browser-downloads"})
OWN_LOWER = frozenset(n.casefold() for n in OWN_NAMES)


def _refused(sentence: str) -> dict[str, object]:
    return {"ok": False, "refused": sentence}


def _relative(work: Path, raw: str) -> tuple[str, ...] | None:
    """The parts of the file's path below the work folder, or None when it is not inside it. A `..` anywhere is no path of ours."""
    given = Path(raw)
    if ".." in given.parts:
        return None
    if not given.is_absolute():
        return tuple(p for p in given.parts if p not in ("", "."))
    for base in (os.path.abspath(work), os.path.realpath(work)):
        try:
            return given.relative_to(base).parts
        except ValueError:
            continue
    return None


def resolve(dirs: ChatDirs, conv: str, file: object) -> dict[str, object]:
    if not isinstance(file, str) or not file.strip() or len(file) > 500 or "\0" in file:
        return _refused("Give the file as a path inside this chat's work folder, e.g. report.pdf.")
    work = dirs.work(conv)
    parts = _relative(work, file.strip())
    outside = "That file is not inside this chat's work folder, so it cannot be sent to a page. Only files of the work folder can."
    if not parts:
        return _refused(outside)
    if any(p.startswith(".") or p.casefold() in SKIP_FOLDERS for p in parts):  # lower case: a Mac's disk does not tell CACHE from cache
        return _refused("That is not a file this chat may send to a page (hidden files and the cache are never sent).")
    if work == dirs.chat(conv) and (parts[0].casefold() in OWN_LOWER or parts[0].casefold().startswith("pins.")):
        return _refused("That is part of the chat's own record, not a file it made: it cannot be sent to a page.")
    root = Path(os.path.realpath(work))
    here = root
    for part in parts:  # a link at any step, even to a place inside the folder, is refused: where it leads can change after this check
        here = here / part
        if here.is_symlink():
            return _refused("That path goes through a link, so it cannot be sent to a page.")
    try:
        info = here.lstat()
    except OSError:
        return _refused("There is no such file in this chat's work folder.")
    if not here.is_file() or os.path.realpath(here) != str(here):
        return _refused(outside)
    if info.st_nlink > 1:
        return _refused("That file has another name somewhere else, so it cannot be sent to a page.")
    if info.st_size > MAX_BYTES:
        return _refused(f"That file is over {MAX_BYTES // (1024 * 1024)} MB: too big to send to a page.")
    return {"ok": True, "path": str(here), "ino": info.st_ino, "size": info.st_size, "name": parts[-1]}


def post(dirs: ChatDirs | None, conv: str | None, raw: bytes) -> tuple[int, dict]:
    if dirs is None or conv is None:
        return 404, {"error": "Uploads are not enabled."}
    try:
        body = json.loads(raw or b"{}")
        if not isinstance(body, dict):
            raise ValueError
        return 200, resolve(dirs, check_id(conv), body.get("file"))
    except (ValueError, UnicodeDecodeError, BadChatId):
        return 400, {"error": "The request was not readable."}
