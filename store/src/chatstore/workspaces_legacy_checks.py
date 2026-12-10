"""The refusals in front of `--remove-legacy` (docs/plans/workspaces.md 9.6). Every function here only reads, and raises `Refused` with a plain reason.

Four things must be true before one old folder is removed:
  1. the apply finished clean (the journal says so, and nothing was rolled back or started again since);
  2. the backup file exists, opens, and holds every file now in the data folder, at its size (the store was stopped when it was taken);
  3. the person confirmed in the app: a small file the app writes, which names the plan and the backup;
  4. no Margin store is running with this data folder (the caller holds the same lock `--apply` holds).
"""

from __future__ import annotations

import hashlib
import json
import os
import tarfile
import time
import zipfile
from dataclasses import dataclass
from pathlib import Path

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
    size: int | None  # None: a link (a symlink or a hard link: tar keeps a second name of a file as a link with no size)
    mtime: int | None


MTIME_SLACK = 2  # seconds: a zip keeps times to two seconds


def archive_files(backup: Path) -> dict[str, Entry]:
    """Every file and link in the archive, after reading ALL of it to prove it is not cut short."""
    found: dict[str, Entry] = {}
    try:
        if zipfile.is_zipfile(backup):
            with zipfile.ZipFile(backup) as archive:
                bad = archive.testzip()
                if bad is not None:
                    raise Refused(f"the backup is damaged (its file {bad} does not read back). Nothing was removed")
                for info in archive.infolist():
                    if not info.is_dir():
                        found[info.filename] = Entry(info.file_size, int(time.mktime((*info.date_time, 0, 0, -1))))
            return found
        with tarfile.open(backup, "r:*") as tar:
            for member in tar:
                if member.isfile():
                    handle = tar.extractfile(member)
                    while handle is not None and handle.read(CHUNK):
                        pass
                    found[member.name] = Entry(member.size, int(member.mtime))
                elif member.issym() or member.islnk():
                    found[member.name] = Entry(None, None)
    except (OSError, tarfile.TarError, zipfile.BadZipFile, EOFError) as error:
        raise Refused(f"the backup file cannot be read as a tar or zip archive ({type(error).__name__}). Nothing was removed") from None
    return found


def disk_files(root: Path) -> dict[str, Entry]:
    """Every file and link now in the data folder. A folder that cannot be read is a refusal: files in it could not be proven to be in the backup."""
    found: dict[str, Entry] = {}
    unreadable: list[str] = []

    def failed(error: OSError) -> None:
        unreadable.append(str(error.filename))

    for current, dirs, files in os.walk(root, followlinks=False, onerror=failed):
        here = Path(current)
        for name in list(dirs):
            if (here / name).is_symlink():
                found[str((here / name).relative_to(root))] = Entry(None, None)
                dirs.remove(name)
        for name in files:
            full = here / name
            if full.is_symlink():
                found[str(full.relative_to(root))] = Entry(None, None)
            else:
                info = full.stat()
                found[str(full.relative_to(root))] = Entry(info.st_size, int(info.st_mtime))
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


def lacking_in(root: Path, held: dict[str, Entry]) -> list[str]:
    """What is on disk and not in the archive (or has another size or time), under the archive's best-fitting top folder name."""
    here, best = disk_files(root), None
    for prefix in ("", f"{root.name}/", "./", f"./{root.name}/"):
        names = {name[len(prefix):]: entry for name, entry in held.items() if name.startswith(prefix)}
        lacking = []
        for rel, entry in here.items():
            if rel in NOT_IN_BACKUP:
                continue
            theirs = names.get(rel)
            if theirs is None:
                lacking.append(f"{rel} (not in the archive)")
            elif entry.size is not None and theirs.size is not None and (entry.size != theirs.size or abs((entry.mtime or 0) - (theirs.mtime or 0)) > MTIME_SLACK):
                lacking.append(f"{rel} (size or time differs)")
        if best is None or len(lacking) < len(best):
            best = lacking
    return best or []


def check_backup(root: Path, backup: Path | None, full: bool) -> None:
    """Refuse unless the backup is a readable archive. `full`: it must also hold every file now in the data folder, with the same size and time (the
    check made once, when the removal begins: after that the removal itself, and the logs it moves, make the folder differ)."""
    if backup is None:
        raise Refused("a backup is required: stop the store, make a full archive of the data folder (tar czf), and pass it with --backup <file>. Nothing was removed")
    if not backup.is_file():
        raise Refused(f"the backup file {backup} does not exist. Nothing was removed")
    here = os.path.realpath(root)
    if os.path.realpath(backup).startswith(here + os.sep):
        raise Refused("the backup must be OUTSIDE the data folder (it would be inside what it protects). Nothing was removed")
    held = archive_files(backup)
    if not full:
        return
    lacking = lacking_in(root, held)
    if lacking:
        raise Refused(f"the backup is not a full archive of the data folder as it is now: {len(lacking)} item(s) are missing or changed since, for example {', '.join(sorted(lacking)[:3])}. "
                      "Make it again with the store stopped. Nothing was removed")


def record_confirmation(root: Path, plan_id: str, backup: Path) -> Path:
    """What the app calls when the person presses "Remove the old folders" (the screen that says where the backup is). The app, not the model, writes it:
    `migrations/` is behind the folder guard. It pins the archive by path, size and SHA-256. Only the store-side half exists today; the screen and its route are a later slice."""
    path = record_dir(root) / CONFIRM_FILE
    write_whole(path, json.dumps({"plan": plan_id, "backup": os.path.realpath(backup), **file_id(backup), "at": int(time.time())}, indent=1) + "\n")
    return path


def check_confirmation(root: Path, plan: Plan, backup: Path) -> None:
    """Refuse unless the person's confirmation names this plan and this backup."""
    path = record_dir(root) / CONFIRM_FILE
    try:
        said = json.loads(path.read_text(encoding="utf-8"))
    except (OSError, ValueError):
        said = None
    if not isinstance(said, dict) or said.get("plan") != plan.plan_id or said.get("backup") != os.path.realpath(backup):
        raise Refused("the person has not confirmed this in the app yet (\"Remove the old folders? A backup is at ...\"). Nothing was removed")
    identity = file_id(backup)
    if said.get("size") != identity["size"] or said.get("sha256") != identity["sha256"]:
        raise Refused("the backup file is not the one the person confirmed (its size or SHA-256 changed since). Confirm again. Nothing was removed")
