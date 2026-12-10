"""Links hiding inside a folder a search tool is about to walk (board C-207).

`grep_search` and `file_glob_search` read everything under their start folder, but the guard only judges the start folder itself. A
link inside it (made by the person, by a cloned project, or by the shell one call earlier) can lead into Margin's private folder
(the database, another chat's notes, the settings). This module walks the folder BEFORE the search and reports every link that leaves it.

How it walks: with `os.scandir`, one folder at a time, and it never follows a link and never opens a file, so a link loop, a named pipe
or a device file cannot hang it. If it cannot be sure (too many entries, too deep, a folder it may not read) it answers `Unchecked`, and the
caller refuses. It never lets an unchecked folder through.

A link whose target does not exist is ignored (the search cannot read it), unless the place it names is inside the private folder, where
it could start to exist later: that one counts. Mount points are not detected (the plan does not ask for it).

Places are compared with `contained` (the disk decides, so `~/.MARGIN` and a differently spelled `~/café` are the same place as the
real one), never by comparing text.

Hard links: a file has no path of its own, so a hard link to a private file looks like any other file. The walk checks every file with
more than one link against the files directly inside the private folder (the database, settings, server.env, approver.json ...), by
device and inode. A hard link to a file deeper in the private folder (a chat's notes) is NOT found: a remaining gap (docs/SECURITY.md).

This scan does not close the race by itself: a link can be made after the scan and before the search runs. Wrapping llama-server in
the macOS sandbox (plan E1, docs/plans/shell-fence.md) is the backstop for that.

The search tools' own source is not in this repository, so it is not known whether they skip `.git` or `node_modules`; the scan skips
nothing, and a folder with more than `LIMIT` entries is refused ("pick a smaller folder").
"""

from __future__ import annotations

import os
from dataclasses import dataclass
from typing import Literal
from pathlib import Path

LIMIT = 20_000  # entries looked at before giving up
MAX_DEPTH = 64  # folders below the start


@dataclass(frozen=True)
class LinkFinding:
    """One link that leaves the folder."""

    link: str
    leads_to: str
    private: bool  # leads into the private folder (or to a folder holding it), outside what this chat may use
    in_data: bool = False  # leads to a place inside the private folder that this chat may use (me/, its own folder): the caller still applies jobguard's rule to it


@dataclass(frozen=True)
class Unchecked:
    """The walk could not finish, so nothing can be said about the folder: the caller must refuse it."""

    reason: Literal["too_many", "unreadable"]


def contained(path: str | Path, root: str | Path) -> bool:
    """Is `path` the same place as `root`, or under it, once links and `..` are followed (and case, where the disk ignores it)?"""
    p, r = os.path.realpath(path), os.path.realpath(root)
    if p == r or p.startswith(r.rstrip("/") + "/"):
        return True
    try:
        root_stat = os.stat(r)
    except OSError:
        return False
    # another spelling of the same place (a case-insensitive disk): ask the disk, from the nearest part of the path that exists
    q = p
    while True:
        try:
            if os.path.samestat(os.stat(q), root_stat):
                return True
        except OSError:
            pass
        parent = os.path.dirname(q)
        if parent == q:
            return False
        q = parent


def _private_files(data_dir: Path, allowed: list[str]) -> dict[tuple[int, int], str]:
    """(device, inode) -> path, for the files directly in the private folder that this chat may not use."""
    found: dict[tuple[int, int], str] = {}
    try:
        with os.scandir(data_dir) as it:
            for entry in it:
                if entry.is_file(follow_symlinks=False) and not any(contained(entry.path, a) for a in allowed):
                    st = entry.stat(follow_symlinks=False)
                    found[(st.st_dev, st.st_ino)] = entry.path
    except OSError:
        pass
    return found


def links_leaving(
    start: Path,
    *,
    inside: list[Path],
    data_dir: Path,
    allowed_private: list[Path],
    limit: int | None = None,
) -> list[LinkFinding] | Unchecked:
    """Every link under `start` that leads outside `start` and `inside`, or into the private folder.

    Returns `Unchecked` when the walk could not finish (limit reached or too deep: `too_many`; unreadable folder: `unreadable`): the caller must refuse then.
    `data_dir` and `allowed_private` are the private folder and the parts of it this chat may use; names for the private folder
    that are themselves links (`~/.llama-ui-lab`) are followed by the real-path step.
    """
    cap = LIMIT if limit is None else limit
    base = os.path.realpath(start)
    if not os.path.isdir(base):
        return []
    homes: list[str | Path] = [base, *inside, *allowed_private]  # a link to the chat's own folders is fine
    data = os.path.realpath(data_dir)
    allowed = [os.path.realpath(p) for p in allowed_private]
    hard = _private_files(Path(data), allowed)
    found: list[LinkFinding] = []
    seen = 0
    stack: list[tuple[str, int]] = [(base, 0)]
    while stack:
        folder, depth = stack.pop()
        if depth > MAX_DEPTH:
            return Unchecked("too_many")
        try:
            with os.scandir(folder) as it:
                entries = list(it)
        except OSError:
            return Unchecked("unreadable")
        for entry in entries:
            seen += 1
            if seen > cap:
                return Unchecked("too_many")
            try:
                if entry.is_symlink():
                    target = os.path.realpath(entry.path)
                    private = (contained(target, data) and not any(contained(target, a) for a in allowed)) or contained(data, target)
                    in_data = not private and contained(target, data)
                    if private or in_data or not any(contained(target, h) for h in homes):
                        if private or in_data or os.path.lexists(target):
                            found.append(LinkFinding(link=entry.path, leads_to=target, private=private, in_data=in_data))
                elif entry.is_dir(follow_symlinks=False):
                    stack.append((entry.path, depth + 1))
                elif hard and entry.is_file(follow_symlinks=False):
                    st = entry.stat(follow_symlinks=False)
                    if st.st_nlink > 1 and (own := hard.get((st.st_dev, st.st_ino))) is not None:
                        found.append(LinkFinding(link=entry.path, leads_to=own, private=True))
            except OSError:
                return Unchecked("unreadable")
    return found
