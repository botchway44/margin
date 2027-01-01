"""Versioned work files (memory v2 slice 7d, docs/plans/memory-v2.md 8.4): what a write is about to replace is kept, never lost.

The model's file tools run in llama-server, so the store cannot sit inside the write. It keeps the OLD content just before the folder guard lets a
write through: `Versions.capture(rel)` copies the file as it is now into `<folder>/.versions/<rel>/v0003` (the file itself keeps its name and is the
latest). Nothing is overwritten and nothing is deleted:

  numbers     one more than the highest ever used for that file (live or archived), so a number is never reused.
  50 kept     the 51st saved version moves the oldest into `archive/` (a rename: the bytes are the same bytes). Nothing is cut.
  whole       a file is kept whole or the write is refused: above `VERSION_MAX_BYTES` `capture` raises, and the guard does not let the write through.
  the same    content as the newest version is not kept twice in a row.
  atomic      a version appears under its name only when complete (temp file, fsync, hard link to the final name which cannot replace anything,
              fsync of the folder). A crash leaves at most a temp file, which the next capture removes.
  safe        no link is followed (every part of the path is checked, files are opened with O_NOFOLLOW), a name that could reach `.versions` itself
              (any case or Unicode spelling) or leave the folder is refused, one lock (flock) covers the whole history folder.
  failure     any problem (disk full, a link in the way, a file too large) raises `VersionError` with plain words; the caller then refuses the write.
              The index (`versions.jsonl`: number, time, size, hash, the tool call) is a convenience: the numbered files are the truth, and a lost
              or torn line only loses the extra facts.

`fault(step)` is called at each step (read, temp-written, linked, logged, archived); tests raise from it to simulate a full disk or a dying process.
"""

from __future__ import annotations

import errno
import fcntl
import hashlib
import json
import os
import re
import secrets
import stat
import time
import unicodedata
from collections.abc import Callable
from dataclasses import dataclass
from pathlib import Path

from .limits import VERSION_KEEP, VERSION_MAX_BYTES

KEEP = VERSION_KEEP
HISTORY = ".versions"
MAX_REL = 1024
MAX_PART = 255
MAX_DEPTH = 32
MAX_TRACKED = 5000
NUMBER = re.compile(r"^v(\d{4,})$")
RESERVED = re.compile(r"^_*(v\d+|versions\.jsonl|archive|\.lock)$", re.IGNORECASE)  # the disk may ignore case: `.LOCK` is `.lock`, `ARCHIVE` is `archive`
TEMP = re.compile(r"^\.pending-[0-9a-f]+\.tmp$")


class VersionError(Exception):
    """The previous content could not be kept. The text is plain words for the person and the model; the write must not go ahead."""


class NoVersion(VersionError):
    pass


@dataclass(frozen=True)
class Saved:
    number: int
    size: int
    skipped: bool  # the newest version already holds exactly this content


@dataclass(frozen=True)
class VersionInfo:
    number: int
    size: int
    time: float
    archived: bool
    tool_call: str
    sha256: str


def _fold(name: str) -> str:
    return unicodedata.normalize("NFD", name).casefold()


def _escape(name: str) -> str:
    """A file name as the name of its history folder: a name that looks like one of the history's own files gets a `_` in front (one-to-one)."""
    return "_" + name if RESERVED.match(name) else name


def _unescape(name: str) -> str:
    return name[1:] if name.startswith("_") and RESERVED.match(name[1:]) else name


def parts_of(rel: str, allow_history: bool = False) -> list[str]:
    """The checked components of a relative file name, or VersionError. `allow_history` lets a piece be named like the history folder (a person's own
    folder may hold one; browsing it is not versioning)."""
    if not isinstance(rel, str) or not rel or len(rel) > MAX_REL:
        raise VersionError("That file name cannot be kept: it is empty or too long.")
    if rel.startswith("/") or any(ord(c) < 32 or ord(c) == 127 for c in rel):
        raise VersionError("That file name cannot be kept: it is not a plain relative name.")
    parts = rel.split("/")
    if len(parts) > MAX_DEPTH:
        raise VersionError("That file is too deep in folders to keep versions of.")
    for part in parts:
        if part in ("", ".", ".."):
            raise VersionError("That file name cannot be kept: it has an empty part, '.' or '..'.")
        if len(part.encode("utf-8", errors="surrogateescape")) > MAX_PART:
            raise VersionError("That file name cannot be kept: a part of it is too long.")
        if not allow_history and _fold(part) == HISTORY:
            raise VersionError("The history folder is Margin's own: files in it are not versioned.")
    return parts


def _words(error: OSError, what: str) -> VersionError:
    if error.errno in (errno.ENOSPC, errno.EDQUOT):
        return VersionError(f"Margin could not keep the previous version of {what}: the disk has no room left. The file was not changed.")
    return VersionError(f"Margin could not keep the previous version of {what} ({error.strerror or 'a disk error'}). The file was not changed.")


class Versions:
    def __init__(self, root: Path, fault: Callable[[str], None] | None = None, keep: int = KEEP, cap: int = VERSION_MAX_BYTES) -> None:
        self.root = Path(root)
        self.fault = fault
        self.keep = keep
        self.cap = cap

    # ---------------------------------------------------------------- paths

    @property
    def history(self) -> Path:
        return self.root / HISTORY

    def _step(self, name: str) -> None:
        if self.fault is not None:
            self.fault(name)

    def _plain_chain(self, base: Path, names: list[str], make: bool) -> Path | None:
        """base/names..., each part checked not to be a link (and a folder, until the last). Missing parts are made when `make`, else None is returned."""
        here = base
        for i, name in enumerate(names):
            here = here / name
            try:
                found = os.lstat(here)
            except FileNotFoundError:
                if not make:
                    return None
                try:
                    os.mkdir(here, 0o700)
                except FileExistsError:
                    pass  # another writer made it a moment ago
                found = os.lstat(here)
            if stat.S_ISLNK(found.st_mode):
                raise VersionError("A link is in the way of this file, so its versions cannot be kept.")
            if i < len(names) - 1 and not stat.S_ISDIR(found.st_mode):
                raise VersionError("A file is in the way of this file's folder.")
        return here

    def _folder(self, rel: str, make: bool) -> Path | None:
        names = [HISTORY, *[_escape(p) for p in parts_of(rel)]]
        found = self._plain_chain(self.root, names, make)
        if found is not None and not stat.S_ISDIR(os.lstat(found).st_mode):
            raise VersionError("Something that is not a folder is in the way of this file's history.")
        return found

    def _numbers(self, folder: Path) -> dict[int, tuple[Path, bool]]:
        """Every saved version of a file: number -> (path, archived)."""
        found: dict[int, tuple[Path, bool]] = {}
        for where, archived in ((folder, False), (folder / "archive", True)):
            try:
                names = os.listdir(where)
            except (FileNotFoundError, NotADirectoryError):
                continue
            for name in names:
                match = NUMBER.match(name)
                if match and not os.path.islink(where / name):
                    found.setdefault(int(match.group(1)), (where / name, archived))
        return found

    # ---------------------------------------------------------------- keeping

    def _open_source(self, rel: str) -> tuple[bytes, int] | None:
        parts = parts_of(rel)
        target = self._plain_chain(self.root, parts, make=False)
        if target is None:
            return None
        try:
            fd = os.open(target, os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK)
        except OSError as error:
            if error.errno in (errno.ELOOP, errno.ENOENT, errno.ENOTDIR):
                raise VersionError("A link is in the way of this file, so its versions cannot be kept.") from error
            raise _words(error, rel) from error
        info = os.fstat(fd)
        if not stat.S_ISREG(info.st_mode):
            os.close(fd)
            return None  # a folder, a pipe: not a file to keep
        with os.fdopen(fd, "rb") as handle:
            if info.st_size > self.cap:
                raise VersionError(f"{rel} is too large to keep a version of ({info.st_size // 1_000_000} MB, the limit is {self.cap // 1_000_000} MB), so it was not replaced. Write a new file with another name instead.")
            data = handle.read(self.cap + 1)
        if len(data) > self.cap:
            raise VersionError(f"{rel} is too large to keep a version of, so it was not replaced. Write a new file with another name instead.")
        return data, info.st_size

    def capture(self, rel: str, tool_call: str = "") -> Saved | None:
        """Keep what `rel` holds now (None: there is nothing to keep). Raises VersionError when it could not be kept: the write must not go ahead."""
        try:
            source = self._open_source(rel)
            self._step("read")
            if source is None:
                return None
            data, size = source
            folder = self._folder(rel, make=True)
            assert folder is not None
            with self._locked():
                return self._save(folder, rel, data, size, tool_call)
        except OSError as error:
            raise _words(error, rel) from error

    def _locked(self) -> "_Lock":
        return _Lock(self.root)

    def _save(self, folder: Path, rel: str, data: bytes, size: int, tool_call: str) -> Saved:
        for name in os.listdir(folder):  # a temp file left by a process that died: we hold the lock, so nobody is writing one
            if TEMP.match(name) and os.path.isfile(folder / name) and not os.path.islink(folder / name):
                os.unlink(folder / name)
        found = self._numbers(folder)
        newest = max(found) if found else 0
        if newest:
            try:
                with open(found[newest][0], "rb") as handle:
                    if handle.read(self.cap + 1) == data:
                        return Saved(newest, size, True)
            except OSError:
                pass
        number = newest + 1
        final = folder / f"v{number:04d}"
        temp = folder / f".pending-{secrets.token_hex(8)}.tmp"
        fd = os.open(temp, os.O_WRONLY | os.O_CREAT | os.O_EXCL | os.O_NOFOLLOW, 0o600)
        try:
            with os.fdopen(fd, "wb") as handle:
                handle.write(data)
                handle.flush()
                os.fsync(handle.fileno())
            self._step("temp-written")
            os.link(temp, final)  # fails when the name exists: a version is never replaced
            self._step("linked")
        except OSError:
            try:
                os.unlink(temp)
            except OSError:
                pass
            raise
        try:
            os.unlink(temp)
        except OSError:
            pass
        self._sync(folder)
        try:
            self._log(folder, number, size, data, tool_call)
            self._step("logged")
            self._archive(folder, rel)
            self._step("archived")
        except OSError:
            pass  # the version is kept; the index line and the tidy-up can wait for the next time
        return Saved(number, size, False)

    @staticmethod
    def _sync(folder: Path) -> None:
        try:
            fd = os.open(folder, os.O_RDONLY | getattr(os, "O_DIRECTORY", 0))
        except OSError:
            return
        try:
            os.fsync(fd)
        except OSError:
            pass
        finally:
            os.close(fd)

    def _log(self, folder: Path, number: int, size: int, data: bytes, tool_call: str) -> None:
        line = json.dumps({"n": number, "t": round(time.time(), 3), "size": size, "sha": hashlib.sha256(data).hexdigest(), "call": tool_call[:200]}, separators=(",", ":")) + "\n"
        fd = os.open(folder / "versions.jsonl", os.O_WRONLY | os.O_CREAT | os.O_APPEND | os.O_NOFOLLOW, 0o600)
        try:
            os.write(fd, line.encode("utf-8"))
            os.fsync(fd)
        finally:
            os.close(fd)

    def _archive(self, folder: Path, rel: str) -> None:
        live = sorted(n for n, (_, archived) in self._numbers(folder).items() if not archived)
        excess = len(live) - self.keep
        if excess <= 0:
            return
        archive = self._plain_chain(folder, ["archive"], make=True)
        assert archive is not None
        for number in live[:excess]:
            name = f"v{number:04d}"
            try:
                os.link(folder / name, archive / name)  # an existing name is never replaced
            except FileExistsError:
                self._same_or_keep(folder / name, archive / name)  # a crash left the version in both places: finish the move
                continue
            self._step("archive-linked")
            os.unlink(folder / name)
        self._sync(archive)
        self._sync(folder)

    @staticmethod
    def _same_or_keep(live: Path, archived: Path) -> None:
        """Both names exist (a crash between the link and the removal): when they are the same file, or hold the same bytes, the live name is
        removed; when they differ nothing is touched (both stay, nothing is lost)."""
        try:
            if os.path.samestat(os.lstat(live), os.lstat(archived)) or live.read_bytes() == archived.read_bytes():
                os.unlink(live)
        except OSError:
            pass

    # ---------------------------------------------------------------- reading

    def listing(self, rel: str) -> list[VersionInfo]:
        """The saved versions of a file, oldest first (the file itself is the latest and is not in the list)."""
        folder = self._folder(rel, make=False)
        if folder is None:
            return []
        facts: dict[int, dict[str, object]] = {}
        try:
            with open(folder / "versions.jsonl", "rb") as handle:
                for raw in handle.read(2_000_000).splitlines():
                    try:
                        item = json.loads(raw)
                    except ValueError:
                        continue  # a torn line
                    if isinstance(item, dict) and isinstance(item.get("n"), int):
                        facts[item["n"]] = item
        except OSError:
            pass
        out: list[VersionInfo] = []
        for number, (path, archived) in sorted(self._numbers(folder).items()):
            try:
                info = os.lstat(path)
            except OSError:
                continue
            fact = facts.get(number, {})
            when, call, sha = fact.get("t"), fact.get("call"), fact.get("sha")
            out.append(VersionInfo(number, info.st_size, float(when) if isinstance(when, (int, float)) else info.st_mtime, archived, call if isinstance(call, str) else "", sha if isinstance(sha, str) else ""))
        return out

    def read(self, rel: str, number: int, limit: int) -> tuple[bytes, bool]:
        """(bytes, cut): at most `limit` bytes of one saved version, and whether it is longer."""
        folder = self._folder(rel, make=False)
        found = self._numbers(folder).get(number) if folder is not None else None
        if found is None:
            raise NoVersion("That version is not here.")
        try:
            fd = os.open(found[0], os.O_RDONLY | os.O_NOFOLLOW)
        except OSError as error:
            raise NoVersion("That version could not be read.") from error
        with os.fdopen(fd, "rb") as handle:
            data = handle.read(limit + 1)
        return data[:limit], len(data) > limit

    def read_latest(self, rel: str, limit: int) -> tuple[bytes, bool, int, float] | None:
        """(bytes, cut, size, modified) of the file as it is now, never through a link; None when it is not a plain file."""
        try:
            target = self._plain_chain(self.root, parts_of(rel), make=False)
            if target is None:
                return None
            fd = os.open(target, os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK)
        except (OSError, VersionError):
            return None
        info = os.fstat(fd)
        if not stat.S_ISREG(info.st_mode):
            os.close(fd)
            return None
        with os.fdopen(fd, "rb") as handle:
            data = handle.read(limit + 1)
        return data[:limit], len(data) > limit, info.st_size, info.st_mtime

    def tracked(self) -> list[str]:
        """Every file that has at least one saved version (it may no longer be in the folder), by name."""
        found: list[str] = []
        top = self.history
        if not top.is_dir() or top.is_symlink():
            return found
        stack: list[tuple[Path, list[str]]] = [(top, [])]
        while stack and len(found) < MAX_TRACKED:
            here, names = stack.pop()
            try:
                entries = sorted(os.scandir(here), key=lambda e: e.name)
            except OSError:
                continue
            if names and any(NUMBER.match(e.name) and e.is_file(follow_symlinks=False) for e in entries):
                found.append("/".join(_unescape(n) for n in names))
            elif names and (here / "archive").is_dir() and not (here / "archive").is_symlink() and any(NUMBER.match(n) for n in os.listdir(here / "archive")):
                found.append("/".join(_unescape(n) for n in names))
            for entry in entries:
                if entry.is_dir(follow_symlinks=False) and entry.name != "archive":
                    stack.append((Path(entry.path), [*names, entry.name]))
        return sorted(set(found))


class _Lock:
    """One flock over a work folder's whole history: two writers (threads or processes) never pick the same number."""

    def __init__(self, root: Path) -> None:
        self.root = root
        self.fd = -1

    def __enter__(self) -> "_Lock":
        folder = self.root / HISTORY
        if os.path.islink(folder):
            raise VersionError("A link is in the way of this folder's history.")
        folder.mkdir(mode=0o700, exist_ok=True)
        self.fd = os.open(folder / ".lock", os.O_RDWR | os.O_CREAT | os.O_NOFOLLOW, 0o600)
        fcntl.flock(self.fd, fcntl.LOCK_EX)
        return self

    def __exit__(self, *_exc: object) -> None:
        if self.fd >= 0:
            os.close(self.fd)  # closing releases the lock
            self.fd = -1
