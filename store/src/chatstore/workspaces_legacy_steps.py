"""The steps of `--remove-legacy` (docs/plans/workspaces.md 9.6, slice W7): take away the old folders the migration left behind, and nothing else.
Each step takes `dry`: True only lists what it would do (into the result), False does it. Every step is idempotent: a second run finds nothing left."""

from __future__ import annotations

import json
import os
import re
import tempfile
from collections.abc import Callable
from dataclasses import dataclass, field
from pathlib import Path

from .approval import Approver
from .chatdirs import ChatDirs, real_dir
from .workspaces_plan import Plan

LOG_FILE = re.compile(r"[^/]+\.log(\.\d+)?")
BACKUP_KEY = "schedule/approver.json.bak-pre-margin-key"
OLD_PREFIX, NEW_PREFIX = "LlamaUi.", "Margin."


@dataclass
class LegacyResult:
    removed: list[str] = field(default_factory=list)  # paths gone (or, in a dry run, that would go)
    moved: list[str] = field(default_factory=list)  # "<from> -> <to>"
    kept: list[str] = field(default_factory=list)  # "<path>: why it stays"
    refusals: list[str] = field(default_factory=list)  # dry run only: why a real run would refuse
    dry_run: bool = False
    journal_lines: int = 0
    _gone: set[str] = field(default_factory=set, repr=False)  # in a dry run: what an earlier step would already have taken

    def drop(self, rel: str) -> None:
        """Note one removal (a folder's name ends with a slash)."""
        self.removed.append(rel)
        self._gone.add(rel.rstrip("/"))

    def is_gone(self, rel: str) -> bool:
        return rel in self._gone

    @property
    def nothing_to_do(self) -> bool:
        return not self.removed and not self.moved


Take = Callable[[Path], bool]  # may this real file be removed?


def rel_of(root: Path, path: Path) -> str:
    return str(path.relative_to(root))


def sweep(root: Path, path: Path, out: LegacyResult, dry: bool, take: Take | None = None) -> bool:
    """Remove links, empty folders and (if `take` says so) files under `path`. Never follows a link. True when `path` itself is gone."""
    if out.is_gone(rel_of(root, path)):
        return True
    if path.is_symlink():
        out.drop(rel_of(root, path))
        if not dry:
            path.unlink()
        return True
    if not path.is_dir():
        if path.exists() and take is not None and take(path):
            out.drop(rel_of(root, path))
            if not dry:
                path.unlink()
            return True
        if path.exists():
            out.kept.append(f"{rel_of(root, path)}: a real file, so it stays")
        return False
    left = [entry for entry in sorted(path.iterdir()) if not sweep(root, entry, out, dry, take)]
    if left:
        return False
    out.drop(rel_of(root, path) + "/")
    if not dry:
        path.rmdir()
    return True


def inside(root: Path, rel: str) -> Path | None:
    """The path for a name the plan gave, or None if it could point outside the data folder."""
    if not rel or os.path.isabs(rel) or ".." in Path(rel).parts:
        return None
    return root / rel


def drop_links(root: Path, plan: Plan, out: LegacyResult, dry: bool) -> None:
    """The links the apply made, wherever they are, and any link directly in schedule/runs/."""
    names = [op.dst for op in plan.ops if op.kind == "symlink"]
    runs = ChatDirs.at(root).schedule / "runs"
    if real_dir(runs):
        names += [rel_of(root, p) for p in sorted(runs.iterdir()) if p.is_symlink()]
    for rel in sorted(set(names)):
        path = inside(root, rel)
        if path is not None and path.is_symlink():
            out.drop(rel)
            if not dry:
                path.unlink()


def same_file(a: Path, b: Path) -> bool:
    """Two DIFFERENT files with the same bytes. Never one file reached by two names (a link on the way): removing it would remove the only copy."""
    if not (a.is_file() and b.is_file()) or a.is_symlink() or b.is_symlink():
        return False
    try:
        if os.path.samefile(a, b):  # device and inode: true for a case-variant name on a case-insensitive disk and for a hard link, which realpath text misses
            return False
    except OSError:
        return False
    return a.read_bytes() == b.read_bytes()


def sweep_old_folders(root: Path, plan: Plan, out: LegacyResult, dry: bool) -> None:
    dirs = ChatDirs.at(root)
    for name in ("search.sqlite",):
        for base in (dirs.legacy_notebooks, dirs.legacy_episodes):
            old = None if base is None else base / name
            if old is not None and old.is_file() and not old.is_symlink():
                out.drop(rel_of(root, old))
                if not dry:
                    old.unlink()
    for base in (dirs.chats, dirs.legacy_notebooks, dirs.legacy_episodes):
        if base is not None and (base.is_symlink() or base.is_dir()):
            sweep(root, base, out, dry)
    for rel in sorted({p for p in plan.legacy if p.startswith("workspaces/")}):
        path = inside(root, rel)
        if path is not None and (path.is_symlink() or path.is_dir()):
            sweep(root, path, out, dry)


def sweep_memory(root: Path, out: LegacyResult, dry: bool) -> None:
    old, me = root / "memory", root / "me"
    if old.is_symlink() or old.is_dir():
        sweep(root, old, out, dry, take=lambda f: f.parent == old and f.name == "MOVED.txt" or same_file(f, me / f.relative_to(old)))


def remove_files(root: Path, out: LegacyResult, dry: bool) -> None:
    backups = root / "schedule-backups"
    if real_dir(backups):
        sweep(root, backups, out, dry, take=lambda _f: True)
    for name in ("MIGRATED",):
        path = root / name
        if path.is_file() and not path.is_symlink():
            out.drop(name)
            if not dry:
                path.unlink()


def approvals_verify(root: Path) -> bool:
    """Every job marked approved still verifies against the CURRENT approval key (the check before the old key's backup goes)."""
    try:
        jobs = json.loads((ChatDirs.at(root).schedule / "jobs.json").read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return False
    approver = Approver(ChatDirs.at(root).schedule / "approver.json")
    return isinstance(jobs, list) and all(
        approver.verify(str(job.get("id")), str(job.get("approvedFingerprint")), job.get("approvalSig")) for job in jobs if isinstance(job, dict) and job.get("approved") is True)


def remove_approver_backup(root: Path, out: LegacyResult, dry: bool) -> None:
    path = root / BACKUP_KEY
    if not (path.is_file() and not path.is_symlink()):
        return
    if not approvals_verify(root):
        out.kept.append(f"{BACKUP_KEY}: an approved job does not verify against the current key, so the old key's backup stays")
        return
    out.drop(BACKUP_KEY)
    if not dry:
        path.unlink()


def move_pool(root: Path, name: str, out: LegacyResult, dry: bool) -> None:
    """outputs/ or claude-run/ into cache/: renamed when cache/<name> is not there; otherwise the old one goes only if every file is already in cache/."""
    old, new = root / name, ChatDirs.at(root).cache / name
    if not real_dir(old):
        return
    if not new.exists():
        out.moved.append(f"{name}/ -> cache/{name}/")
        if not dry:
            new.parent.mkdir(exist_ok=True)
            os.rename(old, new)
        return
    stale = [p for p in old.rglob("*") if p.is_file() and not p.is_symlink() and not same_file(p, new / p.relative_to(old))]
    if stale or any(p.is_symlink() for p in old.rglob("*")):
        out.kept.append(f"{name}/: {len(stale)} file(s) are not in cache/{name}/ yet, so the old folder stays")
        return
    sweep(root, old, out, dry, take=lambda _f: True)


def move_logs(root: Path, out: LegacyResult, dry: bool) -> None:
    for path in sorted(root.iterdir()):
        if path.is_file() and not path.is_symlink() and LOG_FILE.fullmatch(path.name):
            target = root / "logs" / path.name
            if target.exists():
                out.kept.append(f"{path.name}: logs/{path.name} already exists, so it stays")
                continue
            out.moved.append(f"{path.name} -> logs/{path.name}")
            if not dry:
                target.parent.mkdir(exist_ok=True)
                os.rename(path, target)


def same_setting(old: str, new: str) -> bool:
    """The same value: equal text, or equal once read as JSON. A setting the old key holds more of than its twin is NOT the same
    (toolsources/mcp.py still reads the server list from LlamaUi.config when Margin.config has none)."""
    if old == new:
        return True
    try:  # compared as canonical text, so true and 1 (equal in Python) stay different
        return json.dumps(json.loads(old), sort_keys=True) == json.dumps(json.loads(new), sort_keys=True)
    except ValueError:
        return False


def write_private(path: Path, text: str) -> None:
    """A temp file with owner-only permissions, then a rename (as prefs.py does): a crash leaves the old file or the new one, never a 0644 copy."""
    fd, name = tempfile.mkstemp(dir=path.parent, prefix=path.name + ".")  # a name of its own: a stale temp file's mode cannot leak in
    os.fchmod(fd, 0o600)
    with os.fdopen(fd, "w", encoding="utf-8") as handle:
        handle.write(text)
        handle.flush()
        os.fsync(handle.fileno())
    tmp = Path(name)
    os.replace(tmp, path)


def drop_old_settings(root: Path, out: LegacyResult, dry: bool) -> None:
    path = root / "prefs.json"
    try:
        data = json.loads(path.read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return
    if not isinstance(data, dict):
        return
    old: list[str] = []
    for key in sorted(k for k in data if isinstance(k, str) and k.startswith(OLD_PREFIX) and NEW_PREFIX + k[len(OLD_PREFIX):] in data):
        twin = data[NEW_PREFIX + key[len(OLD_PREFIX):]]
        if isinstance(data[key], str) and isinstance(twin, str) and same_setting(data[key], twin):
            old.append(key)
        else:
            out.kept.append(f"prefs.json: setting {key} differs from its {NEW_PREFIX} twin, so it stays")
    if not old:
        return
    for k in old:
        out.drop(f"prefs.json: setting {k}")
    if not dry:
        copy = root / "prefs.json.before-legacy"
        if not copy.exists():
            write_private(copy, path.read_text(encoding="utf-8"))
        for key in old:
            del data[key]
        write_private(path, json.dumps(data, indent=1, sort_keys=True))
