"""The Memory page's "Files" screens (memory v2 slice 7d): the files the model made in a chat's working folder, one file's saved versions, one version's text.

Read only, from the files where they are (nothing is moved, made or repaired by looking). A file's saved versions are the ones versions.py keeps; the file
itself is the latest. Names are checked the same way versions.py checks them, and no link is followed.
"""

from __future__ import annotations

import os
import stat
from collections.abc import Callable
from pathlib import Path

from .chatdirs import OWN_NAMES, ChatDirs
from .jobguard import _fold
from .memory_files import BadRequest, NotFound
from .memory_page import _conv
from .versions import HISTORY, NoVersion, VersionError, Versions

MAX_FILES = 2000
VIEW_BYTES = 200_000  # one file or version shown on a page; a longer one is cut and says so
_OWN = frozenset(_fold(n) for n in OWN_NAMES)


def work_root(dirs: ChatDirs, conv: str) -> Path | None:
    """The folder whose files the model made: `work/` of the chat, or (an old chat that worked in its own folder) the chat folder itself."""
    chat = dirs.chat(conv)
    work = chat / "work"
    try:
        if work.is_dir() and not work.is_symlink():
            return work
        if chat.is_dir() and not chat.is_symlink() and any(_fold(p.name) not in _OWN and not p.name.startswith(("pins.", ".")) for p in chat.iterdir()):
            return chat
    except OSError:
        return None
    return None


def _is_work_name(root: Path, dirs: ChatDirs, conv: str, name: str) -> bool:
    return root != dirs.chat(conv) or (_fold(name) not in _OWN and not name.startswith(("pins.", ".")))


def _walk(root: Path, top_ok: Callable[[str], bool]) -> list[tuple[str, int, float]]:
    found: list[tuple[str, int, float]] = []
    stack: list[tuple[Path, list[str]]] = [(root, [])]
    while stack and len(found) < MAX_FILES:
        here, names = stack.pop()
        try:
            entries = sorted(os.scandir(here), key=lambda e: e.name)
        except OSError:
            continue
        for entry in entries:
            if _fold(entry.name) == HISTORY or (not names and not top_ok(entry.name)):
                continue
            try:
                info = entry.stat(follow_symlinks=False)
            except OSError:
                continue
            if stat.S_ISDIR(info.st_mode):
                stack.append((Path(entry.path), [*names, entry.name]))
            elif stat.S_ISREG(info.st_mode):
                found.append(("/".join([*names, entry.name]), info.st_size, info.st_mtime))
    return found


def files(dirs: ChatDirs, conv: object) -> dict[str, object]:
    chat = _conv(conv)
    root = work_root(dirs, chat)
    if root is None:
        return {"files": [], "more": False}
    versions = Versions(root)
    live = {rel: (size, mtime) for rel, size, mtime in _walk(root, lambda n: _is_work_name(root, dirs, chat, n))}
    rows: list[dict[str, object]] = []
    tracked = set(versions.tracked())
    for rel in sorted(set(live) | tracked, key=lambda r: -(live[r][1] if r in live else 0)):
        try:
            saved = len(versions.listing(rel)) if rel in tracked else 0
        except VersionError:
            saved = 0
        size, mtime = live.get(rel, (0, 0.0))
        rows.append({"path": rel, "present": rel in live, "size": size, "modified": int(mtime * 1000), "saved": saved})
    return {"files": rows[:MAX_FILES], "more": len(rows) > MAX_FILES}


def _checked(dirs: ChatDirs, conv: object, path: object) -> tuple[Versions, str]:
    chat = _conv(conv)
    if not isinstance(path, str):
        raise BadRequest("that is not a file")
    root = work_root(dirs, chat)
    if root is None:
        raise NotFound("this chat has no work files")
    try:
        Versions(root).listing(path)  # checks the name
    except VersionError as error:
        raise BadRequest("that is not a file of this chat") from error
    return Versions(root), path


def file(dirs: ChatDirs, conv: object, path: object) -> dict[str, object]:
    versions, rel = _checked(dirs, conv, path)
    saved = versions.listing(rel)
    latest = versions.read_latest(rel, 0)
    if latest is None and not saved:
        raise NotFound("that file is gone")
    rows = [{"number": s.number, "size": s.size, "time": int(s.time * 1000), "archived": s.archived, "call": s.tool_call} for s in reversed(saved)]
    return {"path": rel, "present": latest is not None, "size": latest[2] if latest else 0, "modified": int(latest[3] * 1000) if latest else 0, "latest": (saved[-1].number + 1) if saved else 1, "versions": rows}


def version(dirs: ChatDirs, conv: object, path: object, number: object) -> dict[str, object]:
    """One saved version's text (`number` a whole number), or the file as it is now (`latest`). Binary content is not shown as text."""
    versions, rel = _checked(dirs, conv, path)
    if number == "latest":
        found = versions.read_latest(rel, VIEW_BYTES)
        if found is None:
            raise NotFound("that file is gone")
        data, cut, size, modified = found
        n = None
    elif isinstance(number, str) and number.isdigit():
        n = int(number)
        try:
            data, cut = versions.read(rel, n, VIEW_BYTES)
        except NoVersion as error:
            raise NotFound(str(error)) from error
        info = next((s for s in versions.listing(rel) if s.number == n), None)
        size, modified = (info.size, info.time) if info else (len(data), 0.0)
    else:
        raise BadRequest("that is not a version")
    text, binary = _text(data, cut)
    return {"path": rel, "number": n, "text": "" if binary else text, "binary": binary, "cut": cut, "size": size, "time": int(modified * 1000)}


def _text(data: bytes, cut: bool) -> tuple[str, bool]:
    """(text, binary). A cut may fall inside a character, so up to three bytes are dropped from the end of a cut file before it counts as not text."""
    for drop in range(4 if cut else 1):
        try:
            text = (data[: len(data) - drop] if drop else data).decode("utf-8")
        except UnicodeDecodeError:
            continue
        return ("", True) if "\x00" in text else (text, False)
    return "", True
