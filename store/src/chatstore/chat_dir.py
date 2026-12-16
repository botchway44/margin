"""One folder of a chat, as the Files tab's folder browser shows it.

    GET /api/artifacts/dir?chat=<id>&path=<rel>&hidden=0|1
        {chat, path, entries: [{name, kind: dir|file, type, size, modified, rel, open}], more, moreAtLeast, hiddenCount, older?}

`path` is the folder inside the chat's own folder: `""` is the top of it (older files, the folder "Earlier files" shows), `work` is where the
model works. Folders come first, then names in natural order (folded with jobguard._fold, digit runs by value: f2 before f10). At most MAX_ENTRIES rows are sent;
`more` counts the rest. Only the first MAX_SEEN entries the disk gives are looked at: past that `moreAtLeast` is true, and the order (folders first
included) holds only for the names that were looked at. Noise (file_noise.py) is left out unless `hidden=1`, and `hiddenCount` says how many it left out.

The fence is the one opening a file runs (chat_artifacts.checked_parts), and the folder is reached piece by piece from the chat's folder with
O_NOFOLLOW, so a link anywhere on the way (a linked folder included) is refused. Nothing is read from a file: each entry is `stat`ed from the open
folder without following links, and a link, a hard-linked file, a FIFO or any other odd entry is skipped, never opened. A dotfile and the app's own
names are never rows (opening refuses them, so a row would be a stub). Every disk error is a 404, never a 500.
"""

from __future__ import annotations

import os
import re
import stat
from urllib.parse import parse_qs

from . import artifacts, file_noise
from .artifacts import ArtifactError
from .chat_artifacts import checked_parts, encode, folder, top_ok
from .chatdirs import ChatDirs, check_id
from .files_page import SOURCES_FILE
from .jobguard import _fold
from .versions import HISTORY

MAX_ENTRIES = 500
MAX_SEEN = 10_000
_FLAGS = os.O_RDONLY | os.O_DIRECTORY | os.O_NOFOLLOW | getattr(os, "O_CLOEXEC", 0)


def _clean(name: str) -> bool:
    """A name that can be shown and opened later: not hidden, not the app's own bookkeeping, no control character, no lone surrogate."""
    if name.startswith(".") or _fold(name) == HISTORY or name == SOURCES_FILE:
        return False
    if any(ord(c) < 32 or ord(c) == 127 for c in name):
        return False
    try:
        name.encode("utf-8")
    except UnicodeEncodeError:
        return False
    return True


clean_name = _clean  # the name check chat_reveal.py runs on every piece (tests plant faults on `_clean` itself)

_DIGITS = re.compile(r"(\d+)")


def _natural(folded: str) -> list[str | int]:
    """A sort key where digit runs count by value; the pieces alternate text, number, text ... so two keys always compare."""
    return [int(piece) if i % 2 else piece for i, piece in enumerate(_DIGITS.split(folded))]


def _entries(fd: int, at_top: bool) -> tuple[list[dict[str, object]], int]:
    """(plain entries, how many were seen) of the open folder; one `stat` each, without following links."""
    found: list[dict[str, object]] = []
    seen = 0
    with os.scandir(fd) as scan:
        for entry in scan:
            seen += 1
            if seen > MAX_SEEN:
                break
            name = entry.name
            if not _clean(name) or (at_top and (name == "work" or not top_ok(name))):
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


def _open_folder(root: os.PathLike[str] | str, parts: list[str]) -> list[int]:
    """The open folders from the chat's folder down to `parts`; the caller closes them all. A link on the way is ELOOP or ENOTDIR."""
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


def _has_older(root: os.PathLike[str] | str, hidden: bool) -> bool:
    """Whether the top of the chat's folder holds files or folders of its own (an older chat kept them there), which the browser shows as "Earlier
    files". Asked with the same rules as listing it: noise does not count unless `hidden`."""
    try:
        opened = _open_folder(root, [])
    except OSError:
        return False
    try:
        found, _ = _entries(opened[0], True)
        return any(hidden or not file_noise.is_noise(str(row["name"]), row["dir"] is True) for row in found)
    except OSError:
        return False
    finally:
        for fd in opened:
            os.close(fd)


def listing(root: os.PathLike[str] | str, conv: str, parts: list[str], hidden: bool) -> dict[str, object]:
    """The answer for one folder (`parts` already checked). OSError means no such folder."""
    opened = _open_folder(root, parts)
    try:
        found, seen = _entries(opened[-1], not parts)
    finally:
        for fd in opened:
            os.close(fd)
    shown = [row for row in found if hidden or not file_noise.is_noise(str(row["name"]), row["dir"] is True)]
    shown.sort(key=lambda row: (row["dir"] is not True, _natural(_fold(str(row["name"]))), str(row["name"])))
    base = "/".join(parts)
    rows: list[dict[str, object]] = []
    for row in shown[:MAX_ENTRIES]:
        name = str(row["name"])
        rel = f"{base}/{name}" if base else name
        rows.append({"name": name, "kind": "dir" if row["dir"] is True else "file", "type": "folder" if row["dir"] is True else artifacts.kind_of(name),
                     "size": row["size"], "modified": row["modified"], "rel": rel, "open": encode(conv, rel)})
    answer: dict[str, object] = {"chat": conv, "path": base, "entries": rows, "more": max(0, len(shown) - MAX_ENTRIES), "moreAtLeast": seen > MAX_SEEN,
                                 "hiddenCount": len(found) - len(shown)}
    if parts == ["work"]:
        answer["older"] = _has_older(root, hidden)
    return answer


def answer(dirs: ChatDirs | None, query: str) -> tuple[int, dict[str, object]]:
    """GET /api/artifacts/dir. A bad id or a name the fence refuses is a 400; a missing chat or folder, a file given for a folder, or a link is a 404."""
    args = parse_qs(query, keep_blank_values=True)
    conv = args.get("chat", [""])[0]
    rel = args.get("path", [""])[0]
    try:
        check_id(conv)
    except ValueError:
        return 400, {"error": "That is not a chat."}
    parts: list[str] = []
    if rel:
        try:
            parts = checked_parts(rel)
        except ArtifactError:
            return 400, {"error": "That is not a folder of this chat."}
    root = folder(dirs, conv) if dirs is not None else None
    nothing: dict[str, object] = {"chat": conv, "path": "/".join(parts), "entries": [], "more": 0, "moreAtLeast": False, "hiddenCount": 0}
    if root is None:
        return (200, nothing) if parts in ([], ["work"]) else (404, {"error": "No such folder."})
    try:
        return 200, listing(root, conv, parts, file_noise.wants_hidden(query))
    except FileNotFoundError:
        if parts != ["work"]:
            return 404, {"error": "No such folder."}
        # an older chat keeps its files at the top and has no work folder: it still says so
        return 200, {**nothing, "older": _has_older(root, file_noise.wants_hidden(query))}
    except OSError:
        return 404, {"error": "No such folder."}
