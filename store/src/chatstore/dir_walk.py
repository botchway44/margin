"""The one walker that lists a folder without trusting it: the chat's own folder (chat_dir.py) and a folder attached to a chat (chat_roots.py) both use it,
so there is one fence, not two copies.

`open_folder` reaches a folder piece by piece from an open root with O_NOFOLLOW (the root itself included), so a link anywhere on the way is refused.
`entries` lists the OPEN folder (scandir on the fd, never on a path), `stat`s each entry without following links, and never opens or reads one: a link, a
hard-linked file, a FIFO, a socket or a device is skipped, so a pipe cannot make a listing hang. Past MAX_SEEN entries it stops looking.
"""

from __future__ import annotations

import os
import re
import stat
from collections.abc import Callable

MAX_ENTRIES = 500
MAX_SEEN = 10_000
_FLAGS = os.O_RDONLY | os.O_DIRECTORY | os.O_NOFOLLOW | getattr(os, "O_CLOEXEC", 0)
_DIGITS = re.compile(r"(\d+)")


def plain_name(name: str) -> bool:
    """A name that can be shown and opened later: not hidden, no control character, no lone surrogate."""
    return not name.startswith(".") and shown_name(name)


def shown_name(name: str) -> bool:
    """A name a page can draw and ask for again: no control character, no lone surrogate. Dotfiles are fine (the file explorer of an attached folder lists everything)."""
    if any(ord(c) < 32 or ord(c) == 127 for c in name):
        return False
    try:
        name.encode("utf-8")
    except UnicodeEncodeError:
        return False
    return True


def natural(folded: str) -> list[str | int]:
    """A sort key where digit runs count by value; the pieces alternate text, number, text ... so two keys always compare."""
    return [int(piece) if i % 2 else piece for i, piece in enumerate(_DIGITS.split(folded))]


def entries(fd: int, accept: Callable[[str], bool], max_seen: int = MAX_SEEN) -> tuple[list[dict[str, object]], int]:
    """(plain entries, how many were seen) of the open folder; `accept` says which names may be rows (past `max_seen` it stops); one `stat` each, without following links."""
    found: list[dict[str, object]] = []
    seen = 0
    with os.scandir(fd) as scan:
        for entry in scan:
            seen += 1
            if seen > max_seen:
                break
            name = entry.name
            if not accept(name):
                continue
            try:
                info = entry.stat(follow_symlinks=False)
            except OSError:
                continue
            if stat.S_ISDIR(info.st_mode):
                is_dir = True
            elif stat.S_ISREG(info.st_mode) and info.st_nlink <= 1:
                is_dir = False
            else:
                continue  # a link, a hard-linked file, a FIFO, a socket, a device
            found.append({"name": name, "dir": is_dir, "size": 0 if is_dir else info.st_size, "modified": info.st_mtime})
    return found, seen


def open_folder(root: os.PathLike[str] | str, parts: list[str]) -> list[int]:
    """The open folders from `root` down to `parts`; the caller closes them all. A link on the way (the root included) is ELOOP or ENOTDIR."""
    opened: list[int] = []
    try:
        opened.append(os.open(root, _FLAGS))
        for part in parts:
            opened.append(os.open(part, _FLAGS, dir_fd=opened[-1]))
    except OSError:
        for fd in opened:
            os.close(fd)
        raise
    return opened
