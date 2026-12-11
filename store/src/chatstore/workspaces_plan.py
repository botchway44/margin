"""The plan for the one-time move of the data folder into workspaces (docs/plans/workspaces.md section 9). READS ONLY: this module never
changes a file or a row, so a dry run is safe whenever it is asked for.

`build_plan(root)` looks at the conversations (a COPY of chats.db is read, so a live database is never touched), `schedule/jobs.json` and the folders,
decides every conversation's workspace, and lists the steps (`Op`s) that bring the folders to the new places. It is deterministic: the same
data gives the same plan and the same `plan_id`, so the id printed by the dry run is the key that lets the apply run on exactly that data.

The rules (each is a test):
  * a conversation that already has a workspace keeps it;
  * the chats that worked in the same OUTSIDE folder become one project named after the folder, with the folder attached;
  * a chat whose `cwd` is inside the data folder gets that `cwd` cleared (empty means the chat's own work/ folder) and an implicit workspace;
  * every other chat gets an implicit workspace (`c-<8 hex>`); a run chat follows its job's chat, or is `me` when the job has no chat;
  * an old folder-notes folder (`workspaces/<name>-<hash>/`) becomes the workspace of its folder (a new project when no chat used it);
  * nothing is overwritten: a step whose target is taken is listed as a conflict and left out, the data stays where it was.
"""

from __future__ import annotations

import hashlib
import json
import os
import re
import shutil
import sqlite3
import tempfile
import time
from collections.abc import Sequence
from dataclasses import dataclass, field
from pathlib import Path

from .chatdirs import RESERVED_WORKSPACES, RUN_CHAT, SAFE_ID, WORKSPACE_ID, ChatDirs, real_dir
from .workspaces import (
    ME,
    AttachedFolder,
    Workspace,
    folder_label,
    folders_text,
    implicit_slug,
    inside,
    name_taken,
    parse_folders,
    parse_record,
    record_text,
    seconds,
    slugify,
    unique_label,
    view_text,
)



def legacy_folder_dir(base: Path, folder: Path) -> Path:
    """Where the notes of a folder were before workspaces: `<folder name>-<hash of its real path>`."""
    resolved = str(folder.expanduser().resolve())
    name = re.sub(r"[^A-Za-z0-9._-]+", "-", Path(resolved).name).strip("-")[:40] or "folder"
    return base / f"{name}-{hashlib.sha1(resolved.encode()).hexdigest()[:8]}"


LEGACY_NOTES = re.compile(r".+-[0-9a-f]{8}")
LINK = "link:"


@dataclass
class Op:
    id: str
    kind: str  # rename | write | symlink | db
    src: str = ""  # rename: where it is now (relative to the data folder)
    dst: str = ""  # rename/write/symlink: where it goes
    text: str = ""  # write: the file's text; symlink: the link's target (relative)
    why: str = ""
    files: dict[str, str] = field(default_factory=dict)  # rename: {path inside src ("" for a file): sha256 or "link:<target>"}
    parents: list[str] = field(default_factory=list)  # folders this step makes (they did not exist when the plan was made), shallowest first
    set_ws: dict[str, str] = field(default_factory=dict)  # db: conversation -> its workspaceId
    clear_cwd: list[str] = field(default_factory=list)  # db: conversations whose data-folder cwd is dropped


@dataclass
class WsPlan:
    id: str
    name: str
    project: bool
    created: int | None
    folders: list[dict[str, object]]
    chats: list[str]
    legacy_dir: str = ""  # the old folder-notes folder this workspace is made from (renamed)


@dataclass
class Plan:
    root: str
    workspaces: list[WsPlan] = field(default_factory=list)
    assign: dict[str, str] = field(default_factory=dict)
    clear_cwd: dict[str, str] = field(default_factory=dict)  # conversation -> the cwd it had (also kept in the journal)
    ops: list[Op] = field(default_factory=list)
    conflicts: list[str] = field(default_factory=list)
    legacy: list[str] = field(default_factory=list)
    notes: list[str] = field(default_factory=list)
    expected: dict[str, str] = field(default_factory=dict)  # every moved file at its FINAL place -> sha256

    def body(self) -> dict[str, object]:
        data = json.loads(self.to_text())
        data.pop("root", None)  # the id is about the data, not about where the folder is
        return data

    def to_text(self) -> str:
        return json.dumps(self, default=lambda o: o.__dict__, indent=1, sort_keys=True)

    @property
    def plan_id(self) -> str:
        return hashlib.sha256(json.dumps(self.body(), sort_keys=True).encode()).hexdigest()[:12]


def plan_from_json(data: object) -> Plan:
    """Read plan.json back. Every field is checked; a plan that does not parse is refused rather than half-run."""
    if not isinstance(data, dict):
        raise ValueError("plan.json is not an object")

    def strs(key: str) -> list[str]:
        value = data.get(key)
        if not isinstance(value, list) or not all(isinstance(v, str) for v in value):
            raise ValueError(f"plan.json: {key} is not a list of text")
        return [str(v) for v in value]

    def pairs(value: object) -> dict[str, str]:
        if not isinstance(value, dict) or not all(isinstance(k, str) and isinstance(v, str) for k, v in value.items()):
            raise ValueError("plan.json: not a map of text")
        return {str(k): str(v) for k, v in value.items()}

    ops: list[Op] = []
    for raw in data.get("ops", []) if isinstance(data.get("ops"), list) else []:
        if not isinstance(raw, dict) or not isinstance(raw.get("id"), str) or not isinstance(raw.get("kind"), str):
            raise ValueError("plan.json: a step is malformed")
        ops.append(Op(raw["id"], raw["kind"], str(raw.get("src", "")), str(raw.get("dst", "")), str(raw.get("text", "")), str(raw.get("why", "")),
                      pairs(raw.get("files", {})), [str(p) for p in raw.get("parents", []) if isinstance(p, str)], pairs(raw.get("set_ws", {})),
                      [str(c) for c in raw.get("clear_cwd", []) if isinstance(c, str)]))
    spaces: list[WsPlan] = []
    for raw in data.get("workspaces", []) if isinstance(data.get("workspaces"), list) else []:
        if not isinstance(raw, dict):
            raise ValueError("plan.json: a workspace is malformed")
        created = raw.get("created")
        spaces.append(WsPlan(str(raw["id"]), str(raw["name"]), bool(raw["project"]), created if isinstance(created, int) else None,
                             [f for f in raw.get("folders", []) if isinstance(f, dict)], [str(c) for c in raw.get("chats", []) if isinstance(c, str)], str(raw.get("legacy_dir", ""))))
    return Plan(str(data.get("root", "")), spaces, pairs(data.get("assign", {})), pairs(data.get("clear_cwd", {})), ops, strs("conflicts"), strs("legacy"), strs("notes"), pairs(data.get("expected", {})))


# ---- reading the data folder (never writing) ------------------------------------------------------------------------------------

def read_conversations(root: Path, wait_seconds: float = 0.05) -> dict[str, dict]:
    """Every conversation, read from a consistent snapshot of the database.
    
    Copies chats.db, chats.db-wal, and chats.db-shm to a temp folder, checking consistency before and after.
    If the files change during copy, retries up to 5 times. Opens the COPY with plain sqlite3.connect.
    """
    source = root / "chats.db"
    if not source.is_file():
        return {}
    
    wal_file = root / "chats.db-wal"
    shm_file = root / "chats.db-shm"
    all_files = [source, wal_file, shm_file]
    
    max_attempts = 5
    
    for attempt in range(max_attempts):
        # Record state before copying
        state_before = {}
        for f in all_files:
            if f.is_file():
                stat = os.stat(f)
                state_before[f.name] = (stat.st_size, stat.st_mtime_ns)
            else:
                state_before[f.name] = None
        
        # Copy to temp folder
        with tempfile.TemporaryDirectory() as temp_dir:
            temp_path = Path(temp_dir)
            for f in all_files:
                if f.is_file():
                    shutil.copyfile(f, temp_path / f.name)
            
            # Record state after copying
            state_after = {}
            for f in all_files:
                if f.is_file():
                    stat = os.stat(f)
                    state_after[f.name] = (stat.st_size, stat.st_mtime_ns)
                else:
                    state_after[f.name] = None
            
            # Check if anything changed
            if state_before == state_after:
                # Consistent copy, read from it
                copy_db = temp_path / "chats.db"
                if copy_db.is_file():
                    src = sqlite3.connect(copy_db)
                    try:
                        found: dict[str, dict] = {}
                        for ident, text in src.execute("SELECT id, data FROM docs WHERE tbl = 'conversations'"):
                            doc = json.loads(text)
                            if isinstance(doc, dict) and isinstance(ident, str):
                                found[ident] = doc
                        return found
                    finally:
                        src.close()
            
            # Files changed, wait and retry
            if attempt < max_attempts - 1:
                time.sleep(wait_seconds)
    
    # All attempts failed
    raise RuntimeError(
        "chat database kept changing while it was read; the store should be stopped first"
    )


def read_json(path: Path) -> object:
    try:
        return json.loads(path.read_text(encoding="utf-8"))
    except (OSError, json.JSONDecodeError):
        return None


def job_parents(root: Path) -> dict[str, str | None]:
    """job id -> the chat it was made in, from schedule/jobs.json (read as plain JSON: the job book is never opened here)."""
    data = read_json(ChatDirs.at(root).schedule / "jobs.json")
    found: dict[str, str | None] = {}
    for job in data if isinstance(data, list) else []:
        if isinstance(job, dict) and isinstance(job.get("id"), str):
            parent = job.get("parent")
            found[job["id"]] = parent if isinstance(parent, str) else None
    return found


def candidate_folders(root: Path, convs: dict[str, dict], extra: Sequence[Path]) -> list[str]:
    """Folders the old folder notes may belong to (their names carry only a hash of the path): every outside cwd, the recent folders, the
    folders with saved permissions, and any the person names with --folder."""
    found: list[str] = []
    for doc in convs.values():
        cwd = doc.get("cwd")
        if isinstance(cwd, str) and cwd.strip() and not inside(cwd, root):
            found.append(cwd)
    state = read_json(root / "workspace.json")
    if isinstance(state, dict):
        for key in ("current", "saved"):
            if isinstance(state.get(key), str):
                found.append(str(state[key]))
        found += [p for p in state.get("recent", []) if isinstance(p, str)] if isinstance(state.get("recent"), list) else []
    found += list(grants(root))
    found += [str(p) for p in extra]
    return sorted(set(os.path.normpath(os.path.expanduser(p)) for p in found if p.strip()))


def grants(root: Path) -> dict[str, list[str]]:
    """The folders the person said "always allow" for, per opened folder (prefs.json, Margin.folderAccess)."""
    prefs = read_json(root / "prefs.json")
    raw = prefs.get("Margin.folderAccess") if isinstance(prefs, dict) else None
    if isinstance(raw, str):
        try:
            raw = json.loads(raw)
        except json.JSONDecodeError:
            return {}
    return {k: [d for d in v if isinstance(d, str)] for k, v in raw.items() if isinstance(k, str) and isinstance(v, list)} if isinstance(raw, dict) else {}


def sha256(path: Path) -> str:
    digest = hashlib.sha256()
    with open(path, "rb") as handle:
        for block in iter(lambda: handle.read(1 << 20), b""):
            digest.update(block)
    return digest.hexdigest()


def hash_tree(path: Path) -> dict[str, str]:
    """{path under `path` ("" for a file): sha256 of each regular file, `link:<target>` for each link}. Links are never followed."""
    if path.is_symlink():
        return {"": LINK + os.readlink(path)}
    if path.is_file():
        return {"": sha256(path)}
    found: dict[str, str] = {}
    for current, dirs, files in os.walk(path, followlinks=False):
        here = Path(current)
        for name in sorted(dirs):
            if (here / name).is_symlink():
                found[str((here / name).relative_to(path))] = LINK + os.readlink(here / name)
        for name in sorted(files):
            full = here / name
            found[str(full.relative_to(path))] = LINK + os.readlink(full) if full.is_symlink() else sha256(full)
    return found


def exact_names(folder: Path) -> set[str]:
    try:
        return set(os.listdir(folder))
    except OSError:
        return set()


def present(path: Path) -> bool:
    """Is there something with exactly this name (a disk that ignores case still tells names apart here), a link included?"""
    return path.name in exact_names(path.parent)


# ---- the plan ----------------------------------------------------------------------------------------------------------------------------

class Builder:
    def __init__(self, root: Path, extra: Sequence[Path]) -> None:
        self.root, self.dirs = root, ChatDirs.at(root)
        self.convs = read_conversations(root)
        self.jobs = job_parents(root)
        self.extra = extra
        self.plan = Plan(str(root))
        self.map: dict[str, str] = {}  # every tracked file, at the place it will be after the steps planned so far
        self.roots: list[str] = []  # the folders (and files) tracked in `map`
        self.moves: list[tuple[str, str]] = []  # the renames planned so far
        self.made: set[str] = set()  # folders the planned steps make
        self.taken: set[str] = set()  # workspace ids in use or planned

    # -- tracking --

    def rel(self, path: Path) -> str:
        return str(path.relative_to(self.root))

    def under(self, path: str, base: str) -> bool:
        return path == base or path.startswith(base + "/")

    def track(self, src: str) -> dict[str, str]:
        """The files under `src` with their hashes: from the disk the first time, from the plan after that."""
        if not any(self.under(src, r) for r in self.roots):
            for rel, digest in hash_tree(self.root / src).items():
                self.map[f"{src}/{rel}" if rel else src] = digest
            self.roots.append(src)
        return {(k[len(src) + 1:] if k != src else ""): v for k, v in self.map.items() if self.under(k, src)}

    def occupied(self, path: str) -> bool:
        """Is something at `path` now, or will a planned step put it there (or will one of its parents' contents arrive there)?"""
        if name_taken(self.root / path) or path in self.made:  # a name that differs only in case is taken too
            return True
        for src, dst in self.moves:
            if self.under(path, dst) and name_taken(self.root / src / path[len(dst) + 1:]):
                return True
        return False

    def missing_parents(self, dst: str) -> list[str]:
        found: list[str] = []
        parent = Path(dst).parent
        while str(parent) not in (".", "") and not (self.root / parent).exists() and str(parent) not in self.made:
            found.append(str(parent))
            parent = parent.parent
        return list(reversed(found))

    # -- steps --

    def rename(self, src: str, dst: str, why: str) -> bool:
        if self.occupied(dst) and not (src.lower() == dst.lower() and Path(src).parent == Path(dst).parent):
            self.plan.conflicts.append(f"{src}: {dst} already exists, so nothing was moved (nothing is ever overwritten)")
            return False
        files = self.track(src)
        parents = self.missing_parents(dst)
        self.made.update(parents)
        self.plan.ops.append(Op(f"o{len(self.plan.ops) + 1:04d}", "rename", src, dst, why=why, files=files, parents=parents))
        self.moves.append((src, dst))
        for key in [k for k in self.map if self.under(k, src)]:
            self.map[dst + key[len(src):]] = self.map.pop(key)
        self.roots = [dst + r[len(src):] if self.under(r, src) else r for r in self.roots]
        return True

    def write(self, dst: str, text: str, why: str) -> None:
        if self.occupied(dst):  # a file of the person's that differs only in case is theirs: never written over
            self.plan.conflicts.append(f"{dst}: something is already there (a name that differs only in case counts), so it was not written")
            return
        parents = self.missing_parents(dst)
        self.made.update(parents)
        self.plan.ops.append(Op(f"o{len(self.plan.ops) + 1:04d}", "write", dst=dst, text=text, why=why, parents=parents))

    def link(self, path: str, target_abs: str, why: str) -> None:
        target = os.path.relpath(self.root / target_abs, (self.root / path).parent)
        self.plan.ops.append(Op(f"o{len(self.plan.ops) + 1:04d}", "symlink", dst=path, text=target, why=why))

    # -- who goes where --

    def run_parts(self, conv: str, doc: dict) -> tuple[str, str] | None:
        found = RUN_CHAT.fullmatch(conv)
        if found:
            return found.group(1), found.group(2)
        run = doc.get("scheduledRun")
        return None if not isinstance(run, dict) else (str(run.get("job")), "") if isinstance(run.get("job"), str) else None

    def existing_workspace(self, ws: str) -> bool:
        return ws == ME or (WORKSPACE_ID.fullmatch(ws) is not None and ws not in RESERVED_WORKSPACES and parse_record(self._text(self.dirs.workspace(ws) / "workspace.json")) is not None)

    @staticmethod
    def _text(path: Path) -> str:
        try:
            return path.read_text(encoding="utf-8")
        except OSError:
            return ""

    def real_workspaces(self) -> set[str]:
        base = self.dirs.workspaces
        return {p.name for p in base.iterdir() if WORKSPACE_ID.fullmatch(p.name) and (p / "workspace.json").is_file()} if base.is_dir() else set()

    def legacy_notes_dirs(self) -> list[Path]:
        base = self.dirs.workspaces
        if not base.is_dir():
            return []
        return [p for p in sorted(base.iterdir()) if real_dir(p) and not (p / "workspace.json").is_file() and LEGACY_NOTES.fullmatch(p.name)]

    def slug(self, base: str) -> str:
        slug, number = base, 1
        while slug.casefold() in {t.casefold() for t in self.taken} or name_taken(self.dirs.workspaces / slug):
            number += 1
            slug = f"{base[: 40 - len(str(number)) - 1]}-{number}"
        self.taken.add(slug)
        return slug

    def decide(self) -> None:
        convs, plan = self.convs, self.plan
        self.taken = set(self.real_workspaces())
        placed: dict[str, str] = {}
        runs: list[str] = []
        todo: list[str] = []
        for conv in sorted(convs):
            doc = convs[conv]
            ws = doc.get("workspaceId")
            if isinstance(ws, str) and self.existing_workspace(ws):
                placed[conv] = ws
            elif self.run_parts(conv, doc) is not None:
                runs.append(conv)
            else:
                if isinstance(ws, str):
                    plan.notes.append(f"{conv}: its workspace {ws!r} does not exist, so it is placed again")
                todo.append(conv)
        # sidebar groups are NOT turned into projects in W1 (plan Q2 is a later slice): the plan only lists which chats are grouped
        grouped: dict[str, list[str]] = {}
        for conv in sorted(convs):
            group = convs[conv].get("groupId")
            if isinstance(group, str) and group:
                grouped.setdefault(group, []).append(conv)
        for group, members in sorted(grouped.items()):
            plan.notes.append(f"sidebar group {group}: {', '.join(members)} (groups do not become projects in this slice; each chat is placed by its folder)")
        # data-folder cwd values are cleared whatever the chat's workspace
        for conv in sorted(convs):
            cwd = convs[conv].get("cwd")
            if isinstance(cwd, str) and inside(cwd, self.root):
                plan.clear_cwd[conv] = cwd
        # the chats that share an outside folder are one project
        groups: dict[str, list[str]] = {}
        shown: dict[str, str] = {}
        for conv in todo:
            cwd = convs[conv].get("cwd")
            if isinstance(cwd, str) and cwd.strip() and not inside(cwd, self.root):
                key = os.path.realpath(os.path.expanduser(cwd))
                groups.setdefault(key, []).append(conv)
                shown.setdefault(key, os.path.normpath(os.path.expanduser(cwd)))
        by_real: dict[str, WsPlan] = {}
        for key in sorted(groups):
            members = groups[key]
            attached = next((ws for ws in sorted(self.real_workspaces()) if any(os.path.realpath(f.path) == key for f in parse_folders(self._text(self.dirs.workspace(ws) / "folders.json")))), None)
            if attached:
                for conv in members:
                    placed[conv] = attached
                continue
            label = Path(shown[key]).name or "folder"
            created = min([c for c in (seconds(convs[m].get("lastModified")) for m in members) if c is not None], default=None)
            project = WsPlan(self.slug(slugify(label)), label, True, created, [], members)
            project.folders = [{"path": shown[key], "label": label, "added": created, "access": "always"}]
            by_real[key] = project
            plan.workspaces.append(project)
            for conv in members:
                placed[conv] = project.id
        # the old folder notes: each belongs to a folder whose name and path hash match
        wanted = {legacy_folder_dir(Path("."), Path(p)).name: p for p in candidate_folders(self.root, convs, self.extra)}
        for old in self.legacy_notes_dirs():
            folder = wanted.get(old.name)
            if folder is None:
                plan.legacy.append(self.rel(old))
                plan.notes.append(f"{self.rel(old)}: the folder these notes belong to is not known, so they stay where they are (name it with --folder)")
                continue
            key = os.path.realpath(os.path.expanduser(folder))
            project = by_real.get(key)
            if project is None:
                label = Path(folder).name or "folder"
                project = WsPlan(self.slug(slugify(label)), label, True, None, [{"path": folder, "label": label, "added": None, "access": "always"}], [])
                by_real[key] = project
                plan.workspaces.append(project)
            project.legacy_dir = self.rel(old)
        # the folders with saved permissions join the project of their opened folder
        for opened, extras in sorted(grants(self.root).items()):
            project = by_real.get(os.path.realpath(opened))
            if project is None:
                plan.notes.append("a saved permission for a folder that no project uses stays in the settings")
                continue
            for directory in extras:
                path = os.path.normpath(directory)
                if path not in [str(f["path"]) for f in project.folders]:
                    label = unique_label(folder_label(path), [str(f["label"]) for f in project.folders])
                    project.folders.append({"path": path, "label": label, "added": None, "access": "always"})
        # everyone else gets a workspace of their own
        for conv in todo:
            if conv not in placed:
                ws = self.slug(implicit_slug(conv))
                plan.workspaces.append(WsPlan(ws, "Chat", False, seconds(convs[conv].get("lastModified")), [], [conv]))
                placed[conv] = ws
        # a run follows the chat its job was made in
        for conv in runs:
            parts = self.run_parts(conv, convs[conv])
            job = parts[0] if parts else ""
            parent = self.jobs.get(job)
            if job not in self.jobs:
                plan.notes.append(f"{conv}: its job {job} is not in the schedule, so it is placed in me (not guessed)")
                placed[conv] = ME
            elif parent and parent in placed:
                placed[conv] = placed[parent]
            else:
                placed[conv] = ME
        plan.assign = dict(sorted(placed.items()))
        for project in plan.workspaces:
            project.chats = sorted(c for c in project.chats)

    def job_folder(self, conv: str) -> str | None:
        """Where a run chat's own folder goes: inside its job's folder, which is inside its parent chat's (or me/jobs/)."""
        parts = self.run_parts(conv, self.convs[conv])
        if parts is None or not RUN_CHAT.fullmatch(conv) or parts[0] not in self.jobs:
            return None
        parent = self.jobs[parts[0]]
        if parent and parent in self.plan.assign and self.plan.assign[parent] != ME and parent in self.convs:
            return self.rel(self.dirs.chat_in(self.plan.assign[parent], parent) / "jobs" / parts[0] / "runs" / parts[1])
        return self.rel(self.dirs.job(parts[0]) / "runs" / parts[1])

    # -- the steps --

    def build(self) -> Plan:
        self.decide()
        plan, dirs = self.plan, self.dirs
        for project in plan.workspaces:  # the records of every workspace made here (a renamed notes folder comes first)
            base = self.rel(dirs.workspace(project.id))
            if project.legacy_dir:
                self.rename(project.legacy_dir, base, "the old folder notes become the workspace of their folder")
                self.notes_steps(project)
            record = Workspace(project.id, project.name, project.project, project.created)
            folders = [AttachedFolder(str(f["path"]), str(f["label"]), project.created, str(f["access"])) for f in project.folders]
            self.write(f"{base}/workspace.json", record_text(record), "the workspace record")
            if folders:
                self.write(f"{base}/folders.json", folders_text(folders), "the attached folders")
            self.write(f"{base}/WORKSPACE.md", view_text(record, folders), "the view of the workspace")
        moved_chats = sorted(c for c in self.convs if c in plan.assign and plan.assign[c] != ME and RUN_CHAT.fullmatch(c) is None)
        for conv in moved_chats:
            self.chat_steps(conv, self.rel(dirs.chat_in(plan.assign[conv], conv)))
        for conv in sorted(c for c in self.convs if RUN_CHAT.fullmatch(c)):
            target = self.job_folder(conv)
            if target is not None:
                self.chat_steps(conv, target)
        for old, name in (("outputs", "cache/outputs"), ("claude-run", "cache/claude-run")):
            if real_dir(self.root / old) and self.rename(old, name, "a cache belongs in cache/"):
                self.link(old, name, "the old name still leads to it")
        self.database_step()
        self.leftovers()
        plan.expected = dict(sorted(self.map.items()))
        return plan

    def chat_steps(self, conv: str, target: str) -> None:
        """Move one chat's folder, notebook and episodes to `target` (a chat folder), leaving a link at each old place."""
        folder = self.dirs.chats / conv
        if real_dir(folder) and self.rename(self.rel(folder), target, "the chat's folder moves into its workspace"):
            self.link(self.rel(folder), target, "the old path still leads to the chat's folder")
        for name, base in (("notebook", self.dirs.legacy_notebooks), ("episodes", self.dirs.legacy_episodes)):
            old = None if base is None else base / conv
            if old is not None and real_dir(old) and self.rename(self.rel(old), f"{target}/{name}", f"the chat's {name} move into its folder"):
                self.link(self.rel(old), f"{target}/{name}", f"the old {name} path still leads to them")

    def notes_steps(self, project: WsPlan) -> None:
        """Inside the renamed notes folder: NOTES.md becomes notes.md, notes/history/ becomes history/, a used work/ becomes notes/old-work/.
        The checks look at the old folder (it has not been renamed yet when the plan is made); the steps use the new names."""
        base, old = f"workspaces/{project.id}", self.root / project.legacy_dir
        if present(old / "NOTES.md"):
            self.rename(f"{base}/NOTES.md", f"{base}/notes.md", "the folder notes are the workspace notes")
        if real_dir(old / "notes" / "history"):
            self.rename(f"{base}/notes/history", f"{base}/history", "one name for the snapshots")
        if real_dir(old / "work") and any((old / "work").iterdir()):
            self.rename(f"{base}/work", f"{base}/notes/old-work", "scratch files of the old folder notes")
        elif real_dir(old / "work"):
            self.plan.legacy.append(f"{base}/work")

    def database_step(self) -> None:
        plan = self.plan
        change = {c: ws for c, ws in plan.assign.items() if self.convs[c].get("workspaceId") != ws}
        clear = sorted(plan.clear_cwd)
        if change or clear:
            self.plan.ops.append(Op(f"o{len(plan.ops) + 1:04d}", "db", why="every conversation gets its workspace; a cwd inside the data folder is cleared", set_ws=change, clear_cwd=clear))

    def leftovers(self) -> None:
        """Folders no conversation owns: listed for the later cleanup, never moved or removed here."""
        known = set(self.convs)
        for base in (self.dirs.chats, self.dirs.legacy_notebooks, self.dirs.legacy_episodes):
            if base is not None and base.is_dir():
                for entry in sorted(base.iterdir()):
                    if real_dir(entry) and SAFE_ID.fullmatch(entry.name) and entry.name not in known:
                        self.plan.legacy.append(self.rel(entry))


def build_plan(root: Path, extra_folders: Sequence[Path] = ()) -> Plan:
    plan = Builder(root, extra_folders).build()
    plan.legacy = sorted(set(plan.legacy))
    plan.notes = sorted(set(plan.notes))
    return plan


__all__ = ["Op", "Plan", "WsPlan", "RESERVED_WORKSPACES", "build_plan", "plan_from_json"]
