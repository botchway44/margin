"""The refusals in front of `--remove-legacy` (docs/plans/workspaces.md 9.6). Every function here only reads, and raises `Refused` with a plain reason.

Four things must be true before one old folder is removed:
  1. the apply finished clean (the journal says so, and nothing was rolled back or started again since);
  2. the backup file exists, opens, and holds every file now in the data folder, at its size (the store was stopped when it was taken);
  3. the person confirmed in the app: a small file the app writes, which names the plan and the backup;
  4. no Margin store is running with this data folder (the caller holds the same lock `--apply` holds).
"""

from __future__ import annotations

import json
import os
import tarfile
import time
import zipfile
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


def archive_files(backup: Path) -> dict[str, int | None]:
    """Every file and link in the archive (name, size; links have None), after reading ALL of it to prove it is not cut short."""
    found: dict[str, int | None] = {}
    try:
        if zipfile.is_zipfile(backup):
            with zipfile.ZipFile(backup) as archive:
                bad = archive.testzip()
                if bad is not None:
                    raise Refused(f"the backup is damaged (its file {bad} does not read back). Nothing was removed")
                for info in archive.infolist():
                    if not info.is_dir():
                        found[info.filename] = info.file_size
            return found
        with tarfile.open(backup, "r:*") as tar:
            for member in tar:
                if member.isfile():
                    handle = tar.extractfile(member)
                    while handle is not None and handle.read(CHUNK):
                        pass
                    found[member.name] = member.size
                elif member.issym() or member.islnk():
                    found[member.name] = None
    except (OSError, tarfile.TarError, zipfile.BadZipFile, EOFError) as error:
        raise Refused(f"the backup file cannot be read as a tar or zip archive ({type(error).__name__}). Nothing was removed") from None
    return found


def disk_files(root: Path) -> dict[str, int | None]:
    """Every file and link now in the data folder (name relative to it, size; links have None)."""
    found: dict[str, int | None] = {}
    for current, dirs, files in os.walk(root, followlinks=False):
        here = Path(current)
        for name in list(dirs):
            if (here / name).is_symlink():
                found[str((here / name).relative_to(root))] = None
                dirs.remove(name)
        for name in files:
            full = here / name
            found[str(full.relative_to(root))] = None if full.is_symlink() else full.stat().st_size
    return found


def check_backup(root: Path, backup: Path | None, full: bool) -> None:
    """Refuse unless the backup is a readable archive. `full`: it must also hold every file now in the data folder (the check made once, when
    the removal begins: after that the removal itself, and the logs it moves, make the folder differ)."""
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
    lacking: list[str] = []
    for prefix in ("", f"{root.name}/", "./", f"./{root.name}/"):
        names = {name[len(prefix):] if name.startswith(prefix) else name: size for name, size in held.items() if name.startswith(prefix)}
        lacking = [rel for rel, size in disk_files(root).items() if rel not in NOT_IN_BACKUP and (rel not in names or (size is not None and names[rel] != size))]
        if not lacking:
            return
    raise Refused(f"the backup is not a full archive of the data folder as it is now: {len(lacking)} item(s) are missing or have another size, for example {', '.join(sorted(lacking)[:3])}. "
                  "Make it again with the store stopped. Nothing was removed")


def record_confirmation(root: Path, plan_id: str, backup: Path) -> Path:
    """What the app calls when the person presses "Remove the old folders" (the screen that says where the backup is). The app, not the model, writes it:
    `migrations/` is behind the folder guard. Only the store-side half exists today; the screen and its route are a later slice."""
    path = record_dir(root) / CONFIRM_FILE
    write_whole(path, json.dumps({"plan": plan_id, "backup": os.path.realpath(backup), "at": int(time.time())}, indent=1) + "\n")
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
