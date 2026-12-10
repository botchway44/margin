"""A migrated data folder with the old leftovers 9.6 lists, for the `--remove-legacy` tests. Throwaway folders only; never ~/.margin."""

from __future__ import annotations

import hashlib
import json
import os
import tarfile
from dataclasses import dataclass
from pathlib import Path

from ws_fixture import JOB_MINE, Fixture, make_data, write

from chatstore import ed25519
from chatstore.approval import approve_message
from chatstore.workspaces_legacy_checks import record_confirmation
from chatstore.workspaces_migrate import apply, dry_run

SECRET = bytes(range(32))
FINGERPRINT = "fp-1"


@dataclass(frozen=True)
class Ready:
    fx: Fixture
    backup: Path
    plan_id: str
    elsewhere: Path  # a file outside the data folder that memory/ links to


def add_leftovers(fx: Fixture, elsewhere: Path) -> None:
    """What the real folder had besides the chats (docs/plans/workspaces.md section 2), before the apply."""
    root = fx.root
    write(elsewhere, "the repo's own notes, outside the data folder\n")
    os.symlink(elsewhere, root / "memory" / "progress.md")
    write(root / "memory" / "MOVED.txt", "moved\n")
    write(root / "me" / "progress.md", "me progress\n")
    write(root / "notebooks" / "search.sqlite", "old index\n")
    write(root / "episodes" / "search.sqlite", "old index\n")
    write(root / "schedule-backups" / "jobs.json.pre-backfill", "[]\n")
    write(root / "MIGRATED", "moved from ~/.llama-ui-lab\n")
    write(root / "store.log", "a log line\n")
    write(root / "claude-run" / "scratch.txt", "scratch\n")
    public = ed25519.public_key(SECRET).hex()
    write(root / "schedule" / "approver.json", json.dumps({"public": public}))
    write(root / "schedule" / "approver.json.bak-pre-margin-key", json.dumps({"public": "00" * 32}))
    jobs = json.loads((root / "schedule" / "jobs.json").read_text())
    for job in jobs:
        if job["id"] == JOB_MINE:
            job.update(approved=True, approvedFingerprint=FINGERPRINT, approvalSig=ed25519.sign(SECRET, approve_message(JOB_MINE, FINGERPRINT)).hex())
    write(root / "schedule" / "jobs.json", json.dumps(jobs))
    write(root / "prefs.json", json.dumps({"Margin.theme": "dark", "LlamaUi.theme": "light", "LlamaUi.only": "kept", "Margin.keep": "1", "LlamaUi.keep": "1", "Margin.cfg": "{\"a\": 1}", "LlamaUi.cfg": "{\"a\":1}"}))


def make_backup(root: Path, where: Path) -> Path:
    where.parent.mkdir(parents=True, exist_ok=True)
    with tarfile.open(where, "w:gz") as tar:
        tar.add(root, arcname=root.name)
    return where


def ready(base: Path, confirmed: bool = True) -> Ready:
    """Leftovers added, the migration applied clean, a full backup taken (store stopped), the person's confirmation recorded."""
    fx = make_data(base)
    elsewhere = base / "Documents" / "CS329Z" / "notes" / "progress.md"
    add_leftovers(fx, elsewhere)
    plan = dry_run(fx.root)
    assert apply(fx.root, confirm=plan.plan_id).ok
    for name in ("outputs", "claude-run"):
        (fx.root / name).unlink()  # the apply left links to cache/; these two came back as real folders (a store that was started again)
    write(fx.root / "outputs" / "pool1.txt", "pool\n")  # the apply moved outputs/ and claude-run/ to cache/; these came back (a store that was started again)
    write(fx.root / "claude-run" / "extra.txt", "not in cache yet\n")
    (fx.root / "schedule" / "runs").mkdir(exist_ok=True)
    os.symlink("../../me/jobs/j-ca7c4a00", fx.root / "schedule" / "runs" / "j-ca7c4a00")
    backup = make_backup(fx.root, base / "backups" / "data.tar.gz")
    if confirmed:
        record_confirmation(fx.root, plan.plan_id, backup)
    return Ready(fx, backup, plan.plan_id, elsewhere)


def snapshot(root: Path) -> dict[str, str]:
    """Every folder (d), file (sha) and link (target) under root, by relative path, links never followed."""
    found: dict[str, str] = {}
    for current, dirs, files in os.walk(root, followlinks=False):
        here = Path(current)
        for name in list(dirs):
            if (here / name).is_symlink():
                found[str((here / name).relative_to(root))] = "l:" + os.readlink(here / name)
                dirs.remove(name)
            else:
                found[str((here / name).relative_to(root))] = "d"
        for name in files:
            full = here / name
            if name == "store.lock" and here == root:
                continue
            found[str(full.relative_to(root))] = "l:" + os.readlink(full) if full.is_symlink() else "f:" + hashlib.sha256(full.read_bytes()).hexdigest()
    return found
