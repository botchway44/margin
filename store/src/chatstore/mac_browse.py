"""Browse this Mac (C-505): the Files panel can list and open any folder the person's user can see, one level at a time. Every route is the PAGE's (the page
token, never the model's read channel), and nothing here writes, logs a path or follows a link.

    GET /api/files/mac/places                      {places: [{id, label, kind, root, rel, refusal}]}   Home, each disk under /Volumes, the whole disk
    GET /api/files/mac/dir?root=<r>&path=<rel>     {root, path, where, refusal, entries, more, moreAtLeast, hiddenCount}   the same rows as rootdir, plus kind link / other
    GET /api/files/mac/file?root=<r>&path=<rel>    the file's bytes, exactly as /api/artifacts/rootfile answers
    GET /api/files/mac/resolve?root=<r>&path=<rel> {root, rel, kind}   where the LINK at that name points, as a place to navigate to

`root` is `mac-home` (the person's home folder) or `mac-disk` (the whole disk, `/`); `path` is relative to it. Rows open as `@mac/<root>/<rel>`.

The fence is the same as for an attached folder (dir_walk.mac_rel, dir_walk.open_folder: every piece reached with O_NOFOLLOW from an open folder, so a link on
the way is a 404), with these differences, all for a file explorer: a piece named `.versions` is a name; links, pipes, sockets, devices and hard-linked files are
rows; a hard-linked file can be read (never a link, a pipe, a socket or a device). A link is never followed here: `resolve` only reads where it points (readlink)
and answers the target's real place, and the page then walks there again from the start. The disk saying no (macOS privacy: EPERM/EACCES) is 403 with
`tcc: true`, so the page can explain it; Margin adds no block of its own, macOS is the gate. `refusal` is why Margin will not ATTACH or work in the folder
(the whole disk, the home folder, its own data folder), so the page can turn those two buttons off; listing and opening are not affected.
"""

from __future__ import annotations

import errno
import os
import stat
from collections.abc import Callable
from pathlib import Path
from urllib.parse import parse_qs

from . import artifacts, dir_walk
from .artifacts import ArtifactDenied, ArtifactError
from .chat_roots import _refusal
from .chatdirs import ChatDirs

PREFIX = "@mac/"
HOME_ROOT = "mac-home"
DISK_ROOT = "mac-disk"
_TCC = "macOS did not let Margin open this. Allow it in System Settings > Privacy & Security."
_NO_FOLDER = "No such folder."


def _base(root: str, home: Path | None) -> str | None:
    """The real folder a root starts at, or None for a name that is not a root."""
    if root == DISK_ROOT:
        return "/"
    if root == HOME_ROOT:
        return os.path.realpath(home if home is not None else Path.home())
    return None


def _args(query: str) -> tuple[str, str]:
    args = parse_qs(query, keep_blank_values=True)
    return args.get("root", [""])[0], args.get("path", [""])[0]


def _place(real: str, home: Path | None) -> tuple[str, str]:
    """(root, rel) of a real path: under the home folder it is `mac-home`, anywhere else `mac-disk`."""
    base = os.path.realpath(home if home is not None else Path.home())
    if real == base:
        return HOME_ROOT, ""
    if real.startswith(base + "/"):
        return HOME_ROOT, real[len(base) + 1:]
    return DISK_ROOT, real.lstrip("/")


def _where(real: str, home: Path | None) -> str:
    """The place as the person reads it: `~` for the home folder (the user name is never shown), else the folder path."""
    base = os.path.realpath(home if home is not None else Path.home())
    if real == base:
        return "~"
    return "~" + real[len(base):] if real.startswith(base + "/") else real


def _join(base: str, parts: list[str]) -> str:
    return os.path.join(base, *parts) if parts else base


def _gate(home: Path | None, query: str) -> tuple[str, str, list[str]]:
    """(root, its real folder, pieces of `path`) or a refusal (status, answer) raised as _Refused."""
    root, rel = _args(query)
    base = _base(root, home)
    if base is None:
        raise _Refused(400, "That is not a place on this Mac.")
    try:
        parts = dir_walk.mac_rel(rel) if rel else []
    except ArtifactError:
        raise _Refused(400, "That is not a folder on this Mac.") from None
    return root, base, parts


class _Refused(Exception):
    def __init__(self, status: int, text: str) -> None:
        super().__init__(text)
        self.answer: tuple[int, dict[str, object]] = (status, {"error": text})


def _denied(error: OSError) -> bool:
    return error.errno in (errno.EPERM, errno.EACCES)


def _tcc() -> tuple[int, dict[str, object]]:
    return 403, {"error": _TCC, "tcc": True}


def places(dirs: ChatDirs | None, home: Path | None) -> tuple[int, dict[str, object]]:
    """GET /api/files/mac/places."""
    found: list[dict[str, object]] = []
    home_real = os.path.realpath(home if home is not None else Path.home())
    found.append({"id": "home", "label": "Home", "kind": "home", "root": HOME_ROOT, "rel": "", "refusal": _refusal(home_real, dirs, home)})
    try:
        with os.scandir("/Volumes") as scan:
            volumes = sorted(entry.name for entry in scan if dir_walk.shown_name(entry.name))
    except OSError:
        volumes = []
    seen: set[str] = {"/", home_real}
    for name in volumes:
        real = os.path.realpath(os.path.join("/Volumes", name))  # a disk's own entry is often a link to "/": that is the whole disk, shown last
        if real in seen or not os.path.isdir(real):
            continue
        seen.add(real)
        root, rel = _place(real, home)
        found.append({"id": f"volume:{name}", "label": name, "kind": "volume", "root": root, "rel": rel, "refusal": _refusal(real, dirs, home)})
    found.append({"id": "disk", "label": "Whole disk", "kind": "disk", "root": DISK_ROOT, "rel": "", "refusal": _refusal("/", dirs, home)})
    return 200, {"places": found}


def listing(dirs: ChatDirs | None, home: Path | None, query: str) -> tuple[int, dict[str, object]]:
    """GET /api/files/mac/dir."""
    try:
        root, base, parts = _gate(home, query)
    except _Refused as refused:
        return refused.answer
    try:
        opened = dir_walk.open_folder(base, parts)
    except OSError as error:
        return _tcc() if _denied(error) else (404, {"error": _NO_FOLDER})
    try:
        rows_found, seen = dir_walk.entries(opened[-1], dir_walk.shown_name, show_all=True)
    except OSError as error:
        return _tcc() if _denied(error) else (404, {"error": _NO_FOLDER})
    finally:
        for fd in opened:
            os.close(fd)
    rel = "/".join(parts)
    out, more = dir_walk.rows_of(rows_found, rel, lambda r: f"{PREFIX}{root}/{r}")
    real = _join(base, parts)
    return 200, {"root": root, "path": rel, "where": _where(real, home), "refusal": _refusal(real, dirs, home), "entries": out, "more": more,
                 "moreAtLeast": seen > dir_walk.MAX_SEEN, "hiddenCount": 0}


def open_file(home: Path | None, query: str, serve: Callable[[bytes, str], None]) -> tuple[int, dict[str, object]] | None:
    """GET /api/files/mac/file. Hands the bytes and content type to `serve` and returns None, or returns the error answer."""
    try:
        _, base, parts = _gate(home, query)
    except _Refused as refused:
        return refused.answer
    if not parts:
        return 400, {"error": "That is not a file on this Mac."}
    try:
        data = artifacts.read_nofollow(Path(base), parts, artifacts.MAX_SERVE, artifacts.MAX_SERVE, allow_links=True)
    except ArtifactDenied:
        return _tcc()
    except (ArtifactError, OSError) as error:
        return 404, {"error": str(error) if isinstance(error, ArtifactError) else "no such file"}
    serve(data, artifacts.content_type_of(parts[-1]))
    return None


def resolve(home: Path | None, query: str) -> tuple[int, dict[str, object]]:
    """GET /api/files/mac/resolve: where the link at `path` points. Only the link's own text is read; the page navigates to the answer from the start."""
    try:
        _, base, parts = _gate(home, query)
    except _Refused as refused:
        return refused.answer
    if not parts:
        return 400, {"error": "That is not a link."}
    try:
        opened = dir_walk.open_folder(base, parts[:-1])
    except OSError as error:
        return _tcc() if _denied(error) else (404, {"error": _NO_FOLDER})
    try:
        name = parts[-1]
        if not stat.S_ISLNK(os.stat(name, dir_fd=opened[-1], follow_symlinks=False).st_mode):
            return 404, {"error": "That is not a link."}
        target = os.readlink(name, dir_fd=opened[-1])
    except OSError as error:
        return _tcc() if _denied(error) else (404, {"error": "That is not a link."})
    finally:
        for fd in opened:
            os.close(fd)
    if "\x00" in target:
        return 404, {"error": "That link goes nowhere."}
    here = _join(base, parts[:-1])
    try:
        real = os.path.realpath(os.path.join(here, target), strict=True)  # names the place only; nothing is opened through it. A loop or a missing target raises.
        kind_bits = os.lstat(real).st_mode
    except (OSError, RuntimeError):
        return 404, {"error": "That link goes nowhere."}
    kind = "dir" if stat.S_ISDIR(kind_bits) else "file" if stat.S_ISREG(kind_bits) else "other"
    root, rel = _place(real, home)
    return 200, {"root": root, "rel": rel, "kind": kind, "open": f"{PREFIX}{root}/{rel}" if rel else f"{PREFIX}{root}"}
