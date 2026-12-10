"""The refusals in front of `--remove-legacy` (docs/plans/workspaces.md 9.6). Every function here only reads, and raises `Refused` with a plain reason.

Four things must be true before one old folder is removed:
  1. the apply finished clean (the journal says so, and nothing was rolled back or started again since);
  2. the backup file exists, opens, and holds every file now in the data folder, as the same kind, size and time (the store was stopped when it was taken).
     An interrupted run being finished needs only the files its remaining steps will remove or move to be in it;
  3. the person confirmed in the app: a small file the app writes, which names the plan and the backup;
  4. no Margin store is running with this data folder (the caller holds the same lock `--apply` holds).
"""

from __future__ import annotations

import hashlib
import io
import json
import os
import tarfile
import time
import zipfile
from collections.abc import Sequence
from dataclasses import dataclass
from pathlib import Path
from typing import BinaryIO

from .workspaces import write_whole
from .workspaces_migrate import JOURNAL, Refused, applied_plan, migration_half_done, read_journal, record_dir
from .workspaces_plan import Plan

CONFIRM_FILE = "remove-legacy.confirmed.json"
LEGACY_JOURNAL = "legacy.jsonl"
NOT_IN_BACKUP = frozenset({"store.lock", f"migrations/workspaces-v1/{CONFIRM_FILE}", f"migrations/workspaces-v1/{LEGACY_JOURNAL}"})  # made after the backup, by design
CHUNK = 1024 * 1024


def applied_clean(root: Path, plan_id: str | None) -> Plan:
    """The plan of the apply that finished clean, or Refused. `plan_id` is what the person typed (`--confirm`)."""
    record = record_dir(root)
    lines = read_journal(record / JOURNAL)
    if migration_half_done(root):
        raise Refused("the migration was started and not finished (or a rollback was): finish it with --apply first. Nothing was removed")
    if any(r.get("t") in ("rollback-begin", "rolledback") for r in lines):
        raise Refused("the migration was rolled back: there is nothing to clean up. Nothing was removed")
    finish = next((r for r in reversed(lines) if r.get("t") == "finish"), None)
    if finish is None:
        raise Refused("the migration has not been applied (the journal has no finish line). Nothing was removed")
    if finish.get("ok") is not True:
        raise Refused("the apply did not finish clean (its journal says ok=false): read migrations/workspaces-v1/report.md. Nothing was removed")
    plan = applied_plan(record, lines)
    if not plan_id:
        raise Refused(f"say which migration to clean up: --confirm {plan.plan_id}")
    if plan_id != plan.plan_id:
        raise Refused(f"that is not the plan that was applied (the journal says {plan.plan_id}, you gave {plan_id}). Nothing was removed")
    return plan


@dataclass(frozen=True)
class Entry:
    kind: str  # "file", "symlink" or "hardlink" (tar keeps a second name of a file as a hard link entry with no size)
    size: int | None = None
    mtime: int | None = None
    target: str = ""  # a hard link entry: the archive name of the file it is another name of


@dataclass(frozen=True)
class Archive:
    held: dict[str, Entry]
    identity: dict[str, object]  # the archive file's size and SHA-256, taken in the same read that listed it


MTIME_SLACK = 2  # seconds: a zip keeps times to two seconds
ZIP_SYMLINK = 0o120000


class Hashing:
    """A read-only stream that hashes everything read through it, so the archive is listed and fingerprinted in ONE pass."""

    def __init__(self, handle: BinaryIO) -> None:
        self.handle, self.digest, self.size = handle, hashlib.sha256(), 0

    def read(self, count: int = -1) -> bytes:
        block = self.handle.read(count)
        self.digest.update(block)
        self.size += len(block)
        return block

    def write(self, data: bytes) -> int:
        raise io.UnsupportedOperation("read only")

    def tell(self) -> int:
        return self.size

    def seek(self, offset: int, whence: int = 0) -> int:
        raise io.UnsupportedOperation("a stream")

    def close(self) -> None:
        pass

    def finish(self) -> dict[str, object]:
        while self.read(CHUNK):
            pass
        return {"size": self.size, "sha256": self.digest.hexdigest()}


def read_archive(backup: Path) -> Archive:
    """Every file and link in the archive, after reading ALL of it (a tar in one streaming pass that also hashes it)."""
    found: dict[str, Entry] = {}
    try:
        if zipfile.is_zipfile(backup):
            before = file_id(backup)
            with zipfile.ZipFile(backup) as archive:
                bad = archive.testzip()
                if bad is not None:
                    raise Refused(f"the backup is damaged (its file {bad} does not read back). Nothing was removed")
                for info in archive.infolist():
                    if not info.is_dir():
                        linked = (info.external_attr >> 16) & 0o170000 == ZIP_SYMLINK
                        found[info.filename] = Entry("symlink" if linked else "file", None if linked else info.file_size, int(time.mktime((*info.date_time, 0, 0, -1))))
            if file_id(backup) != before:
                raise Refused("the backup file changed while it was being read. Nothing was removed")
            return Archive(found, before)
        with open(backup, "rb") as raw:
            hashed = Hashing(raw)
            with tarfile.open(fileobj=hashed, mode="r|*") as tar:
                for member in tar:
                    if member.isfile():
                        handle = tar.extractfile(member)
                        while handle is not None and handle.read(CHUNK):
                            pass
                        found[member.name] = Entry("file", member.size, int(member.mtime))
                    elif member.issym():
                        found[member.name] = Entry("symlink")
                    elif member.islnk():
                        found[member.name] = Entry("hardlink", target=member.linkname)
            return Archive(found, hashed.finish())
    except (OSError, tarfile.TarError, zipfile.BadZipFile, EOFError) as error:
        raise Refused(f"the backup file cannot be read as a tar or zip archive ({type(error).__name__}). Nothing was removed") from None


def entry_of(path: Path) -> Entry:
    info = path.lstat()
    if path.is_symlink():
        return Entry("symlink")
    return Entry("file", info.st_size, int(info.st_mtime))


def disk_files(root: Path) -> dict[str, Entry]:
    """Every file and link now in the data folder. A folder that cannot be read or searched is a refusal: files in it could not be proven to be in the backup."""
    found: dict[str, Entry] = {}
    unreadable: list[str] = []

    def failed(error: OSError) -> None:
        unreadable.append(str(error.filename))

    for current, dirs, files in os.walk(root, followlinks=False, onerror=failed):
        here = Path(current)
        for name in list(dirs):
            if (here / name).is_symlink():
                found[str((here / name).relative_to(root))] = Entry("symlink")
                dirs.remove(name)
        for name in files:
            full = here / name
            try:
                found[str(full.relative_to(root))] = entry_of(full)
            except OSError:
                unreadable.append(str(full))
    if unreadable:
        raise Refused(f"{len(unreadable)} folder(s) in the data folder cannot be read (for example {unreadable[0]}), so the backup cannot be proven to hold their files. Nothing was removed")
    return found


def file_id(path: Path) -> dict[str, object]:
    """The archive file's size and SHA-256: what the confirmation and the journal pin, so a replaced archive is noticed."""
    digest = hashlib.sha256()
    with open(path, "rb") as handle:
        while block := handle.read(CHUNK):
            digest.update(block)
    return {"size": path.stat().st_size, "sha256": digest.hexdigest()}


def problem_with(rel: str, here: Entry, names: dict[str, Entry], prefix: str) -> str | None:
    """Why this file on disk is not proven to be in the archive (None: it is)."""
    theirs = names.get(rel)
    if theirs is None:
        return f"{rel} (not in the archive)"
    if theirs.kind == "hardlink":  # another name of a file: that file must be in the archive, at this size
        origin = names.get(theirs.target[len(prefix):] if theirs.target.startswith(prefix) else theirs.target)
        if here.kind == "file" and origin is not None and origin.kind == "file" and origin.size == here.size and abs((here.mtime or 0) - (origin.mtime or 0)) <= MTIME_SLACK:
            return None  # two names of one file share one time; a file made later under the old name has a later one
        return f"{rel} (kept in the archive only as a link to a file it does not hold)"
    if theirs.kind != here.kind:
        return f"{rel} (a {here.kind} on disk, a {theirs.kind} in the archive)"
    if here.kind == "file" and (here.size != theirs.size or abs((here.mtime or 0) - (theirs.mtime or 0)) > MTIME_SLACK):
        return f"{rel} (size or time differs)"
    return None


def lacking_in(root: Path, held: dict[str, Entry], only: Sequence[str] | None = None) -> list[str]:
    """What is on disk and not proven to be in the archive, under the archive's best-fitting top folder name. `only`: look at just these paths
    (a folder stands for every file under it); otherwise at the whole data folder."""
    if only is None:
        here = {rel: e for rel, e in disk_files(root).items() if rel not in NOT_IN_BACKUP}
    else:
        here = {}
        for rel in only:
            path = root / rel
            if path.is_dir() and not path.is_symlink():
                here.update({str(Path(rel) / r): e for r, e in disk_files(path).items()})
            elif path.exists() or path.is_symlink():
                try:
                    here[rel] = entry_of(path)
                except OSError:
                    raise Refused(f"{rel} cannot be read, so it cannot be proven to be in the backup. Nothing was removed") from None
    best: list[str] | None = None
    for prefix in ("", f"{root.name}/", "./", f"./{root.name}/"):
        names = {name[len(prefix):]: entry for name, entry in held.items() if name.startswith(prefix)}
        lacking = [why for rel, entry in here.items() if (why := problem_with(rel, entry, names, prefix))]
        if best is None or len(lacking) < len(best):
            best = lacking
    return best or []


def inside_folder(root: Path, path: Path) -> bool:
    """Is `path` in the data folder under any spelling: the real path (upper and lower case alike, as on a Mac disk) or any parent that IS the folder (same device and inode)?"""
    here, there = os.path.realpath(root).casefold() + os.sep, os.path.realpath(path).casefold()
    if there.startswith(here):
        return True
    for parent in Path(os.path.realpath(path)).parents:
        try:
            if os.path.samefile(parent, root):
                return True
        except OSError:
            continue
    return False


def open_backup(root: Path, backup: Path | None) -> Archive:
    """The backup, read in full once; refused unless it is a readable archive outside the data folder."""
    if backup is None:
        raise Refused("a backup is required: stop the store, make a full archive of the data folder (tar czf), and pass it with --backup <file>. Nothing was removed")
    if not backup.is_file():
        raise Refused(f"the backup file {backup} does not exist. Nothing was removed")
    if inside_folder(root, backup):
        raise Refused("the backup must be OUTSIDE the data folder (it would be inside what it protects). Nothing was removed")
    return read_archive(backup)


def refuse_if_lacking(lacking: list[str]) -> None:
    if lacking:
        raise Refused(f"the backup is not a full archive of what is about to change: {len(lacking)} item(s) are missing or changed since, for example {', '.join(sorted(lacking)[:3])}. "
                      "Make it again with the store stopped. Nothing was removed")


def check_backup(root: Path, backup: Path | None, full: bool) -> Archive:
    """Refuse unless the backup is a readable archive. `full`: it must also hold every file now in the data folder (same kind, size and time)."""
    archive = open_backup(root, backup)
    if full:
        refuse_if_lacking(lacking_in(root, archive.held))
    return archive


def record_confirmation(root: Path, plan_id: str, backup: Path) -> Path:
    """What the app calls when the person presses "Remove the old folders" (the screen that says where the backup is). The app, not the model, writes it:
    `migrations/` is behind the folder guard. It pins the archive by path, size and SHA-256. Only the store-side half exists today; the screen and its route are a later slice."""
    path = record_dir(root) / CONFIRM_FILE
    write_whole(path, json.dumps({"plan": plan_id, "backup": os.path.realpath(backup), **file_id(backup), "at": int(time.time())}, indent=1) + "\n")
    return path


def check_confirmation(root: Path, plan: Plan, backup: Path, identity: dict[str, object]) -> None:
    """Refuse unless the person's confirmation names this plan and this backup."""
    path = record_dir(root) / CONFIRM_FILE
    try:
        said = json.loads(path.read_text(encoding="utf-8"))
    except (OSError, ValueError):
        said = None
    if not isinstance(said, dict) or said.get("plan") != plan.plan_id or said.get("backup") != os.path.realpath(backup):
        raise Refused("the person has not confirmed this in the app yet (\"Remove the old folders? A backup is at ...\"). Nothing was removed")
    if said.get("size") != identity["size"] or said.get("sha256") != identity["sha256"]:
        raise Refused("the backup file is not the one the person confirmed (its size or SHA-256 changed since). Confirm again. Nothing was removed")
