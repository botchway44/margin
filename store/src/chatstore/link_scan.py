"""Links hiding inside a folder a search tool is about to walk (board C-207).

`grep_search` and `file_glob_search` read everything under their start folder, but the guard only judges the start folder itself. A
link inside it (made by the person, by a cloned project, or by the shell one call earlier) can lead into Margin's private folder
(the database, another chat's notes, the settings). This module walks the folder BEFORE the search and reports every link that leaves it.

How it walks: with `os.scandir`, one folder at a time, and it never follows a link and never opens a file, so a link loop, a named pipe
or a device file cannot hang it. If it cannot be sure (too many entries, too deep, a folder it may not read) it answers `None`, and the
caller refuses. It never lets an unchecked folder through.

A link whose target does not exist is ignored (the search cannot read it), unless the place it names is inside the private folder, where
it could start to exist later: that one counts. Mount points are not detected (the plan does not ask for it).
"""

from __future__ import annotations

import os
from dataclasses import dataclass
from pathlib import Path

LIMIT = 20_000  # entries looked at before giving up
MAX_DEPTH = 64  # folders below the start


@dataclass(frozen=True)
class LinkFinding:
    """One link that leaves the folder."""

    link: str
    leads_to: str
    private: bool  # leads into the private folder (or to a folder holding it), outside what this chat may use


def _under(path: str, root: str) -> bool:
    return path == root or path.startswith(root.rstrip("/") + "/")


def links_leaving(
    start: Path,
    *,
    inside: list[Path],
    data_dir: Path,
    allowed_private: list[Path],
    limit: int | None = None,
) -> list[LinkFinding] | None:
    """Every link under `start` that leads outside `start` and `inside`, or into the private folder.

    Returns `None` when the walk could not finish (limit reached, too deep, unreadable folder): the caller must refuse then.
    `data_dir` and `allowed_private` are the private folder and the parts of it this chat may use; names for the private folder
    that are themselves links (`~/.llama-ui-lab`) are followed by the real-path step.
    """
    cap = LIMIT if limit is None else limit
    base = os.path.realpath(start)
    if not os.path.isdir(base):
        return []
    homes = [base] + [os.path.realpath(p) for p in inside]
    data = os.path.realpath(data_dir)
    allowed = [os.path.realpath(p) for p in allowed_private]
    found: list[LinkFinding] = []
    seen = 0
    stack: list[tuple[str, int]] = [(base, 0)]
    while stack:
        folder, depth = stack.pop()
        if depth > MAX_DEPTH:
            return None
        try:
            with os.scandir(folder) as it:
                entries = list(it)
        except OSError:
            return None
        for entry in entries:
            seen += 1
            if seen > cap:
                return None
            try:
                if entry.is_symlink():
                    target = os.path.realpath(entry.path)
                    private = (_under(target, data) and not any(_under(target, a) for a in allowed)) or _under(data, target)
                    if private or not any(_under(target, h) for h in homes):
                        if private or os.path.lexists(target):
                            found.append(LinkFinding(link=entry.path, leads_to=target, private=private))
                elif entry.is_dir(follow_symlinks=False):
                    stack.append((entry.path, depth + 1))
            except OSError:
                return None
    return found
