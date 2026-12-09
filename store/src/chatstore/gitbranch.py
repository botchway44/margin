"""The git branch of a folder, read from `.git/HEAD` as a file. No git process, no network, nothing outside `.git`.

Only a plain `ref: refs/heads/<name>` answers. A detached HEAD (a commit id), a damaged or oversized HEAD, a folder with no `.git`,
a `.git` or `HEAD` that is a link (never followed: it could point anywhere), and a name with control characters or `..` all answer None.
A linked worktree has a `.git` FILE saying `gitdir: <folder>`. That pointer MAY name a folder anywhere on the disk (it is not
confined to the project); it is used only when it is a real folder (not a link) that holds a real HEAD file, and only its HEAD is
read, and only a `ref: refs/heads/<name>` line ever answers, so nothing else in it can be shown. Bidirectional-control characters
(which can reorder the text on screen) are stripped from the name.
"""

from __future__ import annotations

import re
from pathlib import Path

MAX_HEAD_BYTES = 1024
MAX_NAME_CHARS = 200
BIDI = re.compile("[\u061c\u200e\u200f\u202a-\u202e\u2066-\u2069]")
REF = re.compile(r"ref: refs/heads/(?P<name>[^\x00-\x1f\x7f]+)")


def _git_dir(root: Path) -> Path | None:
    dot = root / ".git"
    try:
        if dot.is_symlink():
            return None
        if dot.is_dir():
            return dot
        if not dot.is_file():
            return None
        with open(dot, "rb") as handle:
            pointer = handle.read(MAX_HEAD_BYTES).decode("utf-8", errors="replace").strip()
    except OSError:
        return None
    if not pointer.startswith("gitdir: ") or "\n" in pointer:
        return None
    target = Path(pointer[len("gitdir: "):])
    target = target if target.is_absolute() else root / target
    try:
        return target if target.is_dir() and not target.is_symlink() else None
    except OSError:
        return None


def git_branch(root: Path) -> str | None:
    """The checked-out branch name, or None (see the module note for every case that gives None)."""
    folder = _git_dir(root)
    if folder is None:
        return None
    head = folder / "HEAD"
    try:
        if head.is_symlink() or not head.is_file():
            return None
        with open(head, "rb") as handle:
            raw = handle.read(MAX_HEAD_BYTES + 1)
    except OSError:
        return None
    if len(raw) > MAX_HEAD_BYTES:
        return None
    found = REF.fullmatch(raw.decode("utf-8", errors="replace").strip())
    name = BIDI.sub("", found.group("name")) if found else ""
    if not name or len(name) > MAX_NAME_CHARS or ".." in name.split("/") or name.startswith("/") or name.endswith("/"):
        return None
    return name
