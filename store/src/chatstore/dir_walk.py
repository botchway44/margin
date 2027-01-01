"""The one walker that lists a folder without trusting it: the chat's own folder (chat_dir.py) and a folder attached to a chat (chat_roots.py) both use it,
so there is one fence, not two copies.

`open_folder` reaches a folder piece by piece from an open root with O_NOFOLLOW (the root itself included), so a link anywhere on the way is refused.
`entries` lists the OPEN folder (scandir on the fd, never on a path), `stat`s each entry without following links, and never opens or reads one: a link, a
hard-linked file, a FIFO, a socket or a device is skipped, so a pipe cannot make a listing hang. Past MAX_SEEN entries it stops looking.
With `show_all` (an attached folder and the whole Mac, where the person wants to see everything) those are rows too: a link (its `readlink` text as a label, never
followed), a pipe, socket or device ("other", never opened) and a hard-linked file. The chat's own folder keeps the strict listing.
"""

from __future__ import annotations

import os
import re
import stat
import unicodedata
from collections.abc import Callable

from . import artifacts
from .versions import VersionError, parts_of

MAX_ENTRIES = 500
MAX_SEEN = 10_000
_FLAGS = os.O_RDONLY | os.O_DIRECTORY | os.O_NOFOLLOW | getattr(os, "O_CLOEXEC", 0)
_DIGITS = re.compile(r"(\d+)")


def _fold(name: str) -> str:
    return unicodedata.normalize("NFD", name).casefold()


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


def mac_rel(rel: str) -> list[str]:
    """The checked pieces of a relative name in a folder of the person's own (an attached folder, the Mac): like a file of a chat, but a piece named like the
    history folder (`.versions`) is just a name here. Raises ArtifactError."""
    try:
        parts = parts_of(rel, allow_history=True)
    except VersionError as error:
        raise artifacts.ArtifactError("no such folder") from error
    if not all(shown_name(part) for part in parts):
        raise artifacts.ArtifactError("no such folder")
    return parts


def link_label(fd: int, name: str) -> str:
    """Where a link points, as text to draw (never followed): control characters and lone surrogates are dropped, at most 300 characters."""
    try:
        target = os.readlink(name, dir_fd=fd)
    except OSError:
        return ""
    return "".join(c for c in target if ord(c) >= 32 and ord(c) != 127 and not 0xD800 <= ord(c) <= 0xDFFF)[:300]


def _icloud(name: str) -> bool:
    return name.startswith(".") and name.endswith(".icloud") and len(name) > 8


def entries(fd: int, accept: Callable[[str], bool], max_seen: int = MAX_SEEN, show_all: bool = False) -> tuple[list[dict[str, object]], int]:
    """(plain entries, how many were seen) of the open folder; `accept` says which names may be rows (past `max_seen` it stops); one `stat` each, without following links.
    With `show_all` every row also carries `kind` (dir, file, link, other) and `label` (a link's target text, or a note on an iCloud placeholder)."""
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
            kind = "dir" if stat.S_ISDIR(info.st_mode) else "file" if stat.S_ISREG(info.st_mode) else "link" if stat.S_ISLNK(info.st_mode) else "other"
            if not show_all and (kind in ("link", "other") or (kind == "file" and info.st_nlink > 1)):
                continue  # a link, a hard-linked file, a FIFO, a socket, a device
            is_dir = kind == "dir"
            row: dict[str, object] = {"name": name, "dir": is_dir, "size": info.st_size if kind == "file" else 0, "modified": info.st_mtime}
            if show_all:
                row["kind"] = kind
                row["label"] = link_label(fd, name) if kind == "link" else "In iCloud, not downloaded to this Mac" if kind == "file" and _icloud(name) else ""
            found.append(row)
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


def rows_of(found: list[dict[str, object]], base: str, opener: Callable[[str], str]) -> tuple[list[dict[str, object]], int]:
    """(the rows a page draws, how many were left past MAX_ENTRIES): folders first, natural order, `opener(rel)` makes the row's tab id. Shared by every listing route."""
    found.sort(key=lambda row: (row["dir"] is not True, natural(_fold(str(row["name"]))), str(row["name"])))
    out: list[dict[str, object]] = []
    for row in found[:MAX_ENTRIES]:
        name = str(row["name"])
        rel = f"{base}/{name}" if base else name
        kind = str(row.get("kind", "dir" if row["dir"] is True else "file"))
        item: dict[str, object] = {"name": name, "kind": kind, "type": "folder" if kind == "dir" else kind if kind in ("link", "other") else artifacts.kind_of(name),
                                   "size": row["size"], "modified": row["modified"], "rel": rel, "open": opener(rel)}
        if "label" in row:
            item["label"] = row["label"]
        out.append(item)
    return out, max(0, len(found) - MAX_ENTRIES)
