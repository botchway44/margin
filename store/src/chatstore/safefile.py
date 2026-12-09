"""Writing files that sit where a chat's model can reach (job folders): never through a link, never readable by others.

The model's file tools (and a shell) can put a link where the store is about to write a temp file. These helpers remove a leftover
temp name first (removing a link removes the link, not what it points at), then make the new file with O_EXCL and O_NOFOLLOW, so a
link made in between is refused, and finish with a rename (which replaces a link at the final name instead of writing through it).
"""

from __future__ import annotations

import os
import secrets
from pathlib import Path


def _temp(path: Path) -> Path:
    temp = path.with_name(path.name + ".tmp")
    try:
        os.unlink(temp)
    except FileNotFoundError:
        pass
    return temp


def write_private(path: Path, data: bytes, unique: bool = False) -> None:
    """Atomic, owner-only (0600 from the first byte), and never through a link. `unique`: a temp name no other writer shares (two store objects
    writing one file at once must not meet on one `.tmp`); a failed write removes its own temp."""
    temp = path.with_name(f"{path.name}.{secrets.token_hex(6)}.tmp") if unique else _temp(path)
    fd = os.open(temp, os.O_WRONLY | os.O_CREAT | os.O_EXCL | os.O_NOFOLLOW, 0o600)
    try:
        with os.fdopen(fd, "wb") as handle:
            handle.write(data)
            handle.flush()
            os.fsync(handle.fileno())
        os.replace(temp, path)
    except BaseException:
        if unique:
            try:
                os.unlink(temp)
            except OSError:
                pass
        raise


def copy_private(source: Path, target: Path) -> None:
    """Copy a file (never reading through a link at the source either) with the same guarantees as write_private."""
    fd = os.open(source, os.O_RDONLY | os.O_NOFOLLOW)
    with os.fdopen(fd, "rb") as handle:
        write_private(target, handle.read())
