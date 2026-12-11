"""Names for job folders: pick a free name and the path it would live at."""

from __future__ import annotations

import re
from pathlib import Path

_NAME = re.compile(r"[A-Za-z0-9._-]{1,80}")


def free_name(taken: set[str], wanted: str) -> str:
    """Return `wanted` if it is not in `taken`, else the first of `wanted-2`, `wanted-3`, ... not in `taken`.

    `wanted` must match ^[A-Za-z0-9._-]{1,80}$ or ValueError("bad job name") is raised.
    """
    if not _NAME.fullmatch(wanted) or wanted in (".", ".."):
        raise ValueError("bad job name")
    if wanted not in taken:
        return wanted
    n = 2
    while True:
        candidate = f"{wanted}-{n}"
        if candidate not in taken:
            return candidate
        n += 1


def existing_names(folder: Path) -> set[str]:
    """The names of the entries (files and folders) directly inside `folder`.

    Returns an empty set when `folder` does not exist or is not a folder. Never raises for a missing folder.
    """
    if not folder.is_dir():
        return set()
    return {entry.name for entry in folder.iterdir()}


def destination(parent: Path, wanted: str) -> Path:
    """Return `parent / free_name(existing_names(parent), wanted)`. Does not create anything."""
    return parent / free_name(existing_names(parent), wanted)