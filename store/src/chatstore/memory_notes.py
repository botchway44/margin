"""The Memory page's one editor: me/rules.md and me/progress.md (memory_page.py shows them, this writes them).

Atomic, owner-only, never through a link, a copy of the replaced text in me/history/ first, the note written BEFORE old copies are tidied, a version check
and one lock per file inside this process. The model edits the same files from a chat with its own file tools and takes no lock, so between the version
check and the rename there is a window of a few microseconds; a lost update there is the same as two people saving one file.
"""

from __future__ import annotations

import os
import threading
import time
from pathlib import Path

from .chatdirs import ChatDirs
from .limits import ME_HISTORY_KEEP, ME_NOTE_MAX_CHARS, NOTE_READ_MAX_BYTES
from .memory_files import EDITABLE, NOTE_FILES, BadRequest, Conflict, _raw, _version, _why_not_editable
from .safefile import write_private

_locks: dict[str, threading.Lock] = {}
_locks_guard = threading.Lock()


def _prune(folder: Path, stem: str) -> None:
    """Keep the newest ME_HISTORY_KEEP copies of one note. Looks at each entry without following links and skips any it cannot read: tidying never stops a save."""
    found: list[tuple[int, str, Path]] = []
    try:
        names = list(folder.glob(f"{stem}-*.md"))
    except OSError:
        return
    for entry in names:
        try:
            found.append((os.lstat(entry).st_mtime_ns, entry.name, entry))
        except OSError:
            continue
    found.sort()
    for _, _, old in found[: max(len(found) - ME_HISTORY_KEEP, 0)]:
        try:
            os.unlink(old)
        except OSError:
            pass


def _lock(path: Path) -> threading.Lock:
    with _locks_guard:
        return _locks.setdefault(str(path), threading.Lock())


def _plain_folder(dirs: ChatDirs, folder: Path, what: str) -> None:
    """The folder exists as a real folder inside the data folder (never a link), or does not exist yet."""
    if not folder.exists() and not folder.is_symlink():
        return
    real = folder.resolve()
    root = dirs.root.resolve()
    if folder.is_symlink() or not folder.is_dir() or (real != root and root not in real.parents):
        raise BadRequest(f"{what} is not a normal folder, so nothing was saved")


def save_me_note(dirs: ChatDirs, key: object, body: object, base: object) -> dict:
    """Replace me/rules.md or me/progress.md. `base` is the version the person was editing: a note that changed since is refused (Conflict).
    The text it replaces is copied to me/history/ first; the new text is written to a temp file and renamed over it (write_private); only then are
    old copies tidied. A note that is too long to read whole, or is not UTF-8, is refused rather than overwritten."""
    if not isinstance(key, str) or key not in EDITABLE:
        raise BadRequest("only your rules and your progress can be edited here")
    if not isinstance(body, str):
        raise BadRequest("the note must be text")
    if len(body) > ME_NOTE_MAX_CHARS:
        raise BadRequest(f"this note is too long: keep it under {ME_NOTE_MAX_CHARS:,} characters ({len(body):,} now)")
    path = dirs.me_file(NOTE_FILES[key])
    with _lock(path):
        current = _raw(dirs, path, NOTE_READ_MAX_BYTES)
        data, cut = current if current else (b"", False)
        reason = _why_not_editable(data, cut, True, False)
        if reason:
            raise BadRequest(reason)
        if base != _version(data):
            raise Conflict("this note changed while you were editing it. Open it again to see the new text")
        _plain_folder(dirs, dirs.me, "your notes folder")
        _plain_folder(dirs, dirs.me_history(), "the folder of old copies")
        dirs.me.mkdir(parents=True, exist_ok=True)
        if data:
            dirs.me_history().mkdir(mode=0o700, exist_ok=True)
            write_private(dirs.me_history() / f"{key}-{time.strftime('%Y%m%dT%H%M%S')}-{_version(data)[:8]}.md", data)
        write_private(path, body.encode("utf-8"))
    _prune(dirs.me_history(), key)
    return {"key": key, "version": _version(body.encode("utf-8")), "chars": len(body)}
