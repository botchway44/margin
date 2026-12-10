"""The small readers and the words of refusal the Memory page and its editor share (memory_page.py, memory_notes.py): a plain file is read without
following a link, from inside the data folder only, and only where the model's own folder guard would let a chat read."""

from __future__ import annotations

import hashlib
import os
from pathlib import Path

from .chatdirs import ChatDirs
from .jobguard import make_refuse
from .limits import NOTE_READ_MAX_BYTES

EDITABLE = ("rules", "progress")
NOTE_FILES = {"rules": "rules.md", "progress": "progress.md", "notes": "notes.md"}
NOTES_MD_REASON = "This file holds what Margin knows about you, for every chat: lines you kept and lines learned from your chats. You cannot type in it, but you can remove a line under Learned from your chats."


class BadRequest(ValueError):
    """The person (or a page) asked for something that is not a name this page knows. The text is plain words."""


class NotFound(LookupError):
    pass


class Conflict(RuntimeError):
    pass



def _readable(dirs: ChatDirs, path: Path) -> bool:
    """A plain file (not a link) whose real place is inside the data folder, and which the model's own guard would let a chat read."""
    try:
        if path.is_symlink() or not path.is_file():
            return False
        real = path.resolve(strict=True)
        root = dirs.root.resolve()
        if root != real and root not in real.parents:
            return False
        return not make_refuse(dirs, lambda _job: None, "me")(str(real), False, False)
    except OSError:
        return False


def _raw(dirs: ChatDirs, path: Path, limit: int) -> tuple[bytes, bool] | None:
    """(bytes, cut) of a plain file: at most `limit` bytes, and whether the file is longer. Opened without following a link."""
    if not _readable(dirs, path):
        return None
    try:
        fd = os.open(path, os.O_RDONLY | os.O_NOFOLLOW)
        with os.fdopen(fd, "rb") as handle:
            data = handle.read(limit + 1)
    except OSError:
        return None
    return data[:limit], len(data) > limit


def _read(dirs: ChatDirs, path: Path, limit: int = NOTE_READ_MAX_BYTES) -> tuple[str, bool] | None:
    """(text, cut) for showing. Damaged UTF-8 shows as replacement marks; nothing that is edited or hashed comes through here."""
    raw = _raw(dirs, path, limit)
    return None if raw is None else (raw[0].decode("utf-8", errors="replace"), raw[1])


def _size(dirs: ChatDirs, path: Path) -> int | None:
    try:
        return path.stat().st_size if _readable(dirs, path) else None
    except OSError:
        return None



def _version(data: bytes) -> str:
    """What the editor sends back: a hash of the bytes it read, so any change to the file (even to bytes that are not text) is noticed."""
    return hashlib.sha256(data).hexdigest()[:16]



def _why_not_editable(data: bytes, cut: bool, mine: bool, notes_md: bool) -> str | None:
    if not mine:
        return NOTES_MD_REASON if notes_md else None
    if cut:
        return f"This note is longer than {NOTE_READ_MAX_BYTES // 1000} KB, too long to edit here. Open the file in a text editor, shorten it, then come back."
    try:
        data.decode("utf-8")
    except UnicodeDecodeError:
        return "This note is not plain text (UTF-8), so editing it here could damage it. Open the file in a text editor."
    return None


# ---------------------------------------------------------------- one part and its exact words


