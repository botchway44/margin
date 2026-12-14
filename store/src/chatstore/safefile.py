"""Writing files that sit where a chat's model can reach (job folders): never through a link, never readable by others.

The model's file tools (and a shell) can put a link where the store is about to write a temp file. These helpers remove a leftover
temp name first (removing a link removes the link, not what it points at), then make the new file with O_EXCL and O_NOFOLLOW, so a
link made in between is refused, and finish with a rename (which replaces a link at the final name instead of writing through it).
"""

from __future__ import annotations

import codecs
import os
import secrets
import stat
from pathlib import Path
from typing import BinaryIO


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


def write_new(path: Path, source: BinaryIO, chunk: int = 1 << 20) -> None:
    """Make `path` from the open file `source`, only if nothing is at that name (a file, a folder or a link, even a dangling one): FileExistsError otherwise.
    The bytes go to a temp file first (owner-only, O_EXCL, O_NOFOLLOW, never through a link) and are linked into place, so the name is never partly written
    and an existing name is never replaced."""
    temp = path.with_name(f".{secrets.token_hex(6)}.tmp")
    fd = os.open(temp, os.O_WRONLY | os.O_CREAT | os.O_EXCL | os.O_NOFOLLOW, 0o600)
    try:
        with os.fdopen(fd, "wb") as handle:
            while True:
                block = source.read(chunk)
                if not block:
                    break
                handle.write(block)
            handle.flush()
            os.fsync(handle.fileno())
        os.link(temp, path)  # fails when anything is at `path`, and never follows a link there
    finally:
        try:
            os.unlink(temp)
        except OSError:
            pass


def write_new_at(dir_fd: int, name: str, source: BinaryIO, chunk: int = 1 << 20) -> None:
    """write_new, but inside an already open folder (`dir_fd`, opened with O_NOFOLLOW): every step goes through that descriptor, so a link put where the folder
    used to be, after it was opened, is never followed. `name` is one plain name. FileExistsError when anything is at that name."""
    temp = f".{secrets.token_hex(6)}.tmp"
    fd = os.open(temp, os.O_WRONLY | os.O_CREAT | os.O_EXCL | os.O_NOFOLLOW, 0o600, dir_fd=dir_fd)
    try:
        with os.fdopen(fd, "wb") as handle:
            while True:
                block = source.read(chunk)
                if not block:
                    break
                handle.write(block)
            handle.flush()
            os.fsync(handle.fileno())
        os.link(temp, name, src_dir_fd=dir_fd, dst_dir_fd=dir_fd, follow_symlinks=False)
    finally:
        try:
            os.unlink(temp, dir_fd=dir_fd)
        except OSError:
            pass


def copy_private(source: Path, target: Path) -> None:
    """Copy a file (never reading through a link at the source either) with the same guarantees as write_private."""
    fd = os.open(source, os.O_RDONLY | os.O_NOFOLLOW)
    with os.fdopen(fd, "rb") as handle:
        write_private(target, handle.read())


def read_plain_text(path: Path, limit: int) -> str | None:
    """The text of a plain file a model can reach (a job's notes.md), or None. The file is opened without following a link and judged by
    the open descriptor (a regular file with one link only), so nothing swapped in after a check can be read. Text that is not valid
    UTF-8 or that holds a NUL byte is None. At most `limit` characters are returned plus a cut mark."""
    try:
        fd = os.open(path, os.O_RDONLY | os.O_NOFOLLOW)
    except OSError:
        return None
    try:
        with os.fdopen(fd, "rb") as handle:
            info = os.fstat(handle.fileno())
            if not stat.S_ISREG(info.st_mode) or info.st_nlink > 1:
                return None
            raw = handle.read(limit * 4 + 1)
    except OSError:
        return None
    try:
        text = codecs.getincrementaldecoder("utf-8")().decode(raw, final=False).strip()  # strict, but a cut at the read limit may end inside a character
    except UnicodeDecodeError:
        return None
    if "\x00" in text:
        return None
    return text if len(text) <= limit else text[:limit] + f"\n[cut off at {limit} characters]"


def quoted(text: str) -> str:
    """Every line starts with '> ': text a model wrote cannot make a heading or a fence line of its own."""
    return "\n".join(f"> {line}" for line in text.splitlines())
