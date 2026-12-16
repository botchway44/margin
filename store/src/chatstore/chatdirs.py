"""Where everything in the data folder lives: ONE module names the paths (docs/plans/workspaces.md section 4.3, memory-v2 section 3.1).

    <data>/me/                                   what the model learns about the PERSON (rules.md, progress.md, notes.md, ME.md)
    <data>/workspaces/<ws>/                      one workspace: workspace.json, folders.json, WORKSPACE.md, and (a project) notes.md, notes/, history/
    <data>/workspaces/<ws>/chats/<chat>/         one folder per chat: CHAT.md, rules.md, progress.md, pins.jsonl, notebook/, episodes/, work/
    .../chats/<chat>/jobs/<job>/                 a scheduled job made in that chat (job.json, rules.md, progress.md, notebook/, runs/);
                                                 a job with no chat lives in <data>/me/jobs/<job>/ (jobfolders.py keeps them)
    .../jobs/<job>/runs/<run>/                   the folder of a run opened as a chat (`sched-<job>-<run>`), beside <run>.json
    <data>/schedule/  <data>/index/  <data>/cache/  <data>/trash/  <data>/logs/  <data>/migrations/

Every chat belongs to one workspace (`workspaceId` on its conversation). The resolver is told how to look that up (`bind_workspaces`).
Until a chat's data has been moved by `workspaces_migrate.py` it is found where it is: `chats/<chat>` (and the memory-v2 places
`notebooks/<chat>`, `episodes/<chat>`, `memory/`, which `migrate_chat` and `ensure_me` still move by rename). Nothing is ever moved under a
chat in use, and a link left at an old path is never mistaken for a folder in use. Both moves are safe to run again.
"""

from __future__ import annotations

import logging
import os
import re
import threading
import unicodedata
from collections.abc import Callable
from dataclasses import dataclass, field
from pathlib import Path

SAFE_ID = re.compile(r"[A-Za-z0-9_-]{1,80}")  # always used with fullmatch: "$" would accept a trailing newline
log = logging.getLogger("chatstore.chatdirs")
# what the app itself keeps in a chat folder; anything else in there is a file the model worked on
OWN_NAMES = frozenset({".versions", "rules.md", "progress.md", "notes.md", "notes.jsonl", "notes.history.jsonl", "CHAT.md", "notebook", "episodes", "work", "jobs", "runs", "history", "pins.jsonl", "pins.older.jsonl", "board.excalidraw", "board.excalidraw.bad", "board.excalidraw.tmp"})
PIN_NAMES = frozenset({"pins.jsonl", "pins.older.jsonl"})  # the two files only the store writes (pins.py); its temp and set-aside copies begin with "pins." too
ME_FILES = ("rules.md", "progress.md")
MOVED_NOTE = "MOVED.txt"
JOB_ID = re.compile(r"j-[0-9a-f]{8}")
WORKSPACE_ID = re.compile(r"[a-z0-9][a-z0-9-]{0,39}")  # a slug: always used with fullmatch
RESERVED_WORKSPACES = frozenset({"me", "index", "cache", "trash"})  # `me` is also the workspaceId of a run chat whose job lives in me/jobs/
WORKSPACE_NOTE_FILES = ("rules.md", "progress.md", "notes.md")  # a workspace's own notes: the model reads and writes them (its own workspace only)
WORKSPACE_VIEW = "WORKSPACE.md"  # a view made by code: the model reads it, never writes it
RUN_CHAT = re.compile(r"sched-(j-[0-9a-f]{8})-([A-Za-z0-9_-]{1,80})")  # the id runchat.py gives a run opened as a chat


class BadChatId(ValueError):
    pass


def check_workspace(ws: object) -> str:
    """A workspace id that is safe to turn into a path: a slug, never a path. (`me` and the other reserved names are refused: `me` is a workspaceId but has no workspace folder.)"""
    if not isinstance(ws, str) or not WORKSPACE_ID.fullmatch(ws) or ws in RESERVED_WORKSPACES:
        raise BadChatId("bad workspace id")
    return ws


def real_dir(path: Path) -> bool:
    """A folder that is really there: a link left behind by a move does not count."""
    return path.is_dir() and not path.is_symlink()


def check_id(conv: object) -> str:
    if not isinstance(conv, str) or not SAFE_ID.fullmatch(conv):
        raise BadChatId("bad conversation id")
    return conv


@dataclass(frozen=True)
class ChatDirs:
    chats: Path
    me: Path
    index: Path
    legacy_notebooks: Path | None = None
    legacy_episodes: Path | None = None
    legacy_memory: Path | None = None
    _moved: set[str] = field(default_factory=set, compare=False, repr=False)
    _jobs: dict[str, Callable[[str], str | None]] = field(default_factory=dict, compare=False, repr=False)
    _ws: dict[str, Callable[[str], str | None]] = field(default_factory=dict, compare=False, repr=False)
    _held: dict[str, str] = field(default_factory=dict, compare=False, repr=False)
    _lock: threading.Lock = field(default_factory=threading.Lock, compare=False, repr=False)

    @classmethod
    def at(cls, root: Path) -> ChatDirs:
        """The standard layout under one data folder (the old folders are at their old places, for the migration)."""
        return cls(root / "chats", root / "me", root / "index", root / "notebooks", root / "episodes", root / "memory")

    @property
    def root(self) -> Path:
        return self.chats.parent

    def bind_jobs(self, parent_of: Callable[[str], str | None]) -> None:
        """Tell the resolver how to find a job's parent chat (the job book knows it), so a run chat's folder can be named."""
        self._jobs["parent"] = parent_of

    def bind_workspaces(self, workspace_of: Callable[[str], str | None]) -> None:
        """Tell the resolver how to find a chat's workspace (its conversation's `workspaceId`; None when it has none yet)."""
        self._ws["of"] = workspace_of

    def hold(self, conv: str, ws: str) -> None:
        """While a chat is being moved, every reader resolves THIS workspace for it (the old one until its folder is renamed, then the new one), so
        a request that arrives mid-move can never make the old folder again."""
        self._held[conv] = ws

    def release(self, conv: str) -> None:
        self._held.pop(conv, None)

    # --- the data folder's own places (nothing else builds these) ---

    @property
    def workspaces(self) -> Path:
        return self.root / "workspaces"

    @property
    def cache(self) -> Path:
        return self.root / "cache"

    @property
    def trash(self) -> Path:
        return self.root / "trash"

    @property
    def logs(self) -> Path:
        return self.root / "logs"

    @property
    def schedule(self) -> Path:
        return self.root / "schedule"

    @property
    def migrations(self) -> Path:
        """The migration's own record (plan, journal, report, the database backup)."""
        return self.root / "migrations" / "workspaces-v1"

    @property
    def moves_journal(self) -> Path:
        """The journal of chats moved between workspaces (workspace_ops.py): an intent line, then a done line."""
        return self.root / "migrations" / "moves.jsonl"

    @property
    def job_detach_journal(self) -> Path:
        """The record of chat deletes whose jobs have not all moved yet (jobmoves.py): an intent line, then a done line."""
        return self.root / "migrations" / "job-detach.jsonl"

    def outputs(self) -> Path:
        """The pool of saved whole tool outputs: a cache. An old `outputs/` that is still there stays the pool until the cleanup moves it."""
        old = self.root / "outputs"
        return old if real_dir(old) and not (self.cache / "outputs").exists() else self.cache / "outputs"

    def claude_run(self) -> Path:
        """The folder the claude/codex CLIs run in (a cache)."""
        old = self.root / "claude-run"
        return old if real_dir(old) and not (self.cache / "claude-run").exists() else self.cache / "claude-run"

    @staticmethod
    def outputs_in(episodes_dir: Path) -> Path:
        """The saved copies of tool outputs a chat's ledger points at, inside its episodes folder."""
        return episodes_dir / "outputs"

    def workspace(self, ws: object) -> Path:
        return self.workspaces / check_workspace(ws)

    def chat_in(self, ws: object, conv: object) -> Path:
        """Where a chat's folder belongs in a workspace. Makes nothing and looks at nothing."""
        return self.workspace(ws) / "chats" / check_id(conv)

    def workspace_chats(self, ws: object) -> Path:
        return self.workspace(ws) / "chats"

    def job(self, job_id: object, parent: object = None) -> Path:
        """The folder of a job: inside its chat's folder, or `me/jobs/` for a job with no chat. A parent that is not a plain id
        (never a path) counts as no parent."""
        if not isinstance(job_id, str) or not JOB_ID.fullmatch(job_id):
            raise BadChatId("bad job id")
        if isinstance(parent, str) and SAFE_ID.fullmatch(parent):
            return self._home(parent) / "jobs" / job_id
        return self.me / "jobs" / job_id

    def job_roots(self) -> list[Path]:
        """Every `jobs/` folder that can hold job folders: one per chat (in a workspace, or still at the old place), one per workspace, and `me/jobs/`."""
        roots = [self.me / "jobs"]
        if self.chats.is_dir():
            roots += [p / "jobs" for p in sorted(self.chats.iterdir()) if SAFE_ID.fullmatch(p.name) and real_dir(p) and real_dir(p / "jobs")]
        if self.workspaces.is_dir():
            for space in sorted(self.workspaces.iterdir()):
                if not WORKSPACE_ID.fullmatch(space.name) or not real_dir(space):
                    continue
                if real_dir(space / "jobs"):
                    roots.append(space / "jobs")
                if (space / "chats").is_dir():
                    roots += [p / "jobs" for p in sorted((space / "chats").iterdir()) if SAFE_ID.fullmatch(p.name) and real_dir(p) and real_dir(p / "jobs")]
        return roots

    @staticmethod
    def run_chat_parts(conv: object) -> tuple[str, str] | None:
        """(job id, run id) for a run opened as a chat (`sched-<job>-<run>`), else None."""
        found = RUN_CHAT.fullmatch(conv) if isinstance(conv, str) else None
        return (found.group(1), found.group(2)) if found else None

    def _home(self, conv: str) -> Path:
        """A chat's folder in its workspace, or at the old `chats/<chat>` while its data has not been moved. A run opened as a chat is
        not looked up here (it lives inside its job)."""
        plain = self.chats / conv
        lookup = self._ws.get("of")
        ws = self._held.get(conv) or (lookup(conv) if lookup is not None else None)
        if ws is None or not WORKSPACE_ID.fullmatch(ws) or ws in RESERVED_WORKSPACES:  # `me` and the other reserved names are not workspace folders
            return plain
        placed = self.chat_in(ws, conv)
        return placed if placed.exists() or not real_dir(plain) else plain

    def chat(self, conv: object) -> Path:
        """A chat's folder. A run opened as a chat has its folder inside its job (`jobs/<job>/runs/<run>/`), unless the old place
        already holds one (then that stays: nothing is moved under a chat in use) or the job is not known."""
        conv = check_id(conv)
        parts = self.run_chat_parts(conv)
        lookup = self._jobs.get("parent")
        in_use = real_dir(self.chats / conv) or any(legacy is not None and real_dir(legacy / conv) for legacy in (self.legacy_notebooks, self.legacy_episodes))
        if parts is None or lookup is None or in_use:
            return self._home(conv) if parts is None else self.chats / conv
        try:
            parent = lookup(parts[0])
        except (LookupError, ValueError):  # an unknown job means the plain path
            return self.chats / conv
        return self.job(parts[0], parent) / "runs" / parts[1]

    def work(self, conv: object) -> Path:
        """The folder the model works in when none was chosen. New chats: `chats/<chat>/work/`, made on first ask, so files the
        model makes never mix with the chat's record. A chat that already worked in its own folder keeps that folder (its files
        stay where they are; nothing is moved under a chat in use)."""
        folder = self.chat(conv)
        work = folder / "work"
        if not work.is_dir() and folder.is_dir() and any(p.name not in OWN_NAMES and not p.name.lower().startswith("pins.") for p in folder.iterdir()):
            return folder
        work.mkdir(parents=True, exist_ok=True)
        return work

    def _place(self, conv: object, legacy: Path | None, name: str) -> Path:
        """Where a chat's notebook or episodes folder is NOW: moved into the chat folder when that is possible, else the old
        folder where it still is (never both, never lost)."""
        self.migrate_chat(conv)
        old = legacy / check_id(conv) if legacy is not None else None
        if old is not None and old.is_dir() and not old.is_symlink():
            return old  # the move did not happen (target in the way, or the disk refused): keep using it
        return self.chat(conv) / name

    def notebook(self, conv: object) -> Path:
        """The chat's notebook folder. The first time a chat is asked for, its old folder is moved here."""
        return self._place(conv, self.legacy_notebooks, "notebook")

    def episodes(self, conv: object) -> Path:
        return self._place(conv, self.legacy_episodes, "episodes")

    def episodes_where_it_is(self, conv: object) -> Path:
        """The chat's episodes folder wherever it is now, WITHOUT moving anything (a search across every chat must not
        migrate every chat)."""
        old = self.legacy_episodes / check_id(conv) if self.legacy_episodes else None
        return old if old is not None and old.is_dir() and not old.is_symlink() else self.chat_episodes(conv)

    def chat_episodes(self, conv: object) -> Path:
        """`<chat>/episodes` where it belongs, without moving or checking anything."""
        return self.chat(conv) / "episodes"

    @staticmethod
    def node_name(index: int, ext: str = "md") -> str:
        """`node-03.md` / `node-03.json`: the note of compaction 3 (the summary tree, memory_tree.py)."""
        return f"node-{index:02d}.{ext}"

    @staticmethod
    def group_name(number: int, ext: str = "md") -> str:
        return f"group-{number:02d}.{ext}"

    def node_file(self, conv: object, index: int, ext: str = "md") -> Path:
        return self.episodes(conv) / self.node_name(index, ext)

    def group_file(self, conv: object, number: int, ext: str = "md") -> Path:
        return self.episodes(conv) / self.group_name(number, ext)

    def tree_file(self, conv: object) -> Path:
        """tree.json: the ids, titles, parents, times and the manifest of one chat. Derived: memory_tree.rebuild makes it again from the node files."""
        return self.episodes(conv) / "tree.json"

    def notebook_where_it_is(self, conv: object) -> Path:
        """The chat's notebook folder wherever it is now, WITHOUT moving anything (the Memory page lists many chats)."""
        old = self.legacy_notebooks / check_id(conv) if self.legacy_notebooks else None
        return old if old is not None and old.is_dir() and not old.is_symlink() else self.chat(conv) / "notebook"

    def notebook_index(self, conv: object) -> Path:
        return self.notebook_where_it_is(conv) / "index.md"

    def notebook_pages(self, conv: object) -> Path:
        return self.notebook_where_it_is(conv) / "pages"

    @staticmethod
    def is_pin_name(name: str) -> bool:
        """One of the two pin files, in any spelling a case-insensitive disk would treat as the same name (`pinſ.jsonl` folds to `pins.jsonl`): the model's
        file tools may read them and never write them (jobguard.py, which also compares the files themselves)."""
        return unicodedata.normalize("NFD", name).casefold() in PIN_NAMES

    def pins_file(self, conv: object) -> Path:
        """The one store of a chat's pins (pins.py): one JSON line per pin, written by the store only."""
        return self.chat(conv) / "pins.jsonl"

    def pins_older_file(self, conv: object) -> Path:
        """Pins the cap moved out of the active list (never deleted); the same line shape as pins.jsonl."""
        return self.chat(conv) / "pins.older.jsonl"

    def chat_file(self, conv: object, name: str) -> Path:
        """A note file of one chat (`rules.md`, `progress.md`, `notes.md`); never moves anything."""
        return self.chat(conv) / name

    def me_jobs(self) -> Path:
        """Where the jobs that belong to no chat keep their folders."""
        return self.me / "jobs"

    @staticmethod
    def transcript_name(index: int) -> str:
        """`episode-03.transcript.md`: the exact words of compaction 3."""
        return f"episode-{index:02d}.transcript.md"

    def node_path_at(self, conv: object, index: int, ext: str = "md") -> Path:
        """A node's file wherever the chat's episodes are NOW, without moving anything (a page that only looks must not migrate a chat)."""
        return self.episodes_where_it_is(conv) / self.node_name(index, ext)

    def group_path_at(self, conv: object, number: int, ext: str = "md") -> Path:
        return self.episodes_where_it_is(conv) / self.group_name(number, ext)

    def tree_path_at(self, conv: object) -> Path:
        return self.episodes_where_it_is(conv) / "tree.json"

    def transcript_path_at(self, conv: object, index: int) -> Path:
        return self.episodes_where_it_is(conv) / self.transcript_name(index)

    def me_file(self, name: str) -> Path:
        """One of the person's own notes (`rules.md`, `progress.md`, `notes.md`): the Memory page's editor writes these two places only."""
        return self.me / name

    def me_history(self) -> Path:
        """The copies of a note the editor replaced (`me/history/`), so a save never loses the text it overwrote. `me/history/consolidate/` holds the daily consolidation's records and the byte copies Undo restores (me_changes.py)."""
        return self.me / "history"

    def workspace_chat_folders(self) -> list[Path]:
        """Every chat folder inside a workspace (`workspaces/*/chats/*`), not following links."""
        found: list[Path] = []
        if self.workspaces.is_dir():
            for space in sorted(self.workspaces.iterdir()):
                chats = space / "chats"
                if WORKSPACE_ID.fullmatch(space.name) and real_dir(space) and chats.is_dir():
                    found += [p for p in sorted(chats.iterdir()) if SAFE_ID.fullmatch(p.name) and real_dir(p)]
        return found

    def chat_ids(self) -> list[str]:
        """Every chat that has a folder of its own, in either layout (a run opened as a chat belongs to its job, not here)."""
        ids: set[str] = set()
        for root in (self.chats, self.legacy_notebooks, self.legacy_episodes):
            if root is not None and root.is_dir():
                ids |= {p.name for p in root.iterdir() if SAFE_ID.fullmatch(p.name) and p.is_dir() and not RUN_CHAT.fullmatch(p.name)}
        ids |= {p.name for p in self.workspace_chat_folders() if not RUN_CHAT.fullmatch(p.name)}
        return sorted(ids)

    def legacy_roots(self) -> list[Path]:
        return [p for p in (self.legacy_notebooks, self.legacy_episodes, self.legacy_memory) if p is not None]

    def chat_ids_with_episodes(self) -> list[str]:
        ids: set[str] = set()
        if self.chats.is_dir():
            ids |= {p.name for p in self.chats.iterdir() if SAFE_ID.fullmatch(p.name) and (p / "episodes").is_dir()}
        ids |= {p.name for p in self.workspace_chat_folders() if (p / "episodes").is_dir()}
        if self.legacy_episodes is not None and self.legacy_episodes.is_dir():
            ids |= {p.name for p in self.legacy_episodes.iterdir() if SAFE_ID.fullmatch(p.name) and p.is_dir()}
        return sorted(ids)

    def output_globs(self) -> list[tuple[Path, str]]:
        """Where copies of saved tool outputs live (ledger.py): (folder, glob) pairs, new place first."""
        found = [(self.chats, "*/episodes/outputs"), (self.workspaces, "*/chats/*/episodes/outputs")]
        if self.legacy_episodes is not None:
            found.append((self.legacy_episodes, "*/outputs"))
        return found

    def workspace_of(self, conv: object) -> str | None:
        """The workspace folder a chat's notes belong to (its conversation's `workspaceId`), or None: the chat has none yet, it is a run
        chat of a job with no chat (`me`), or the stored id is not a safe folder name."""
        conv = check_id(conv)
        lookup = self._ws.get("of")
        ws = self._held.get(conv) or (lookup(conv) if lookup is not None else None)
        return ws if isinstance(ws, str) and WORKSPACE_ID.fullmatch(ws) and ws not in RESERVED_WORKSPACES else None

    def is_unplaced(self, conv: object) -> bool:
        """True for a chat the store has no workspace for (stored before workspaces, until the migration; or no record at all). A run chat of a job
        with no chat has the workspace `me`: it IS placed, it just has no workspace folder (`workspace_of` is None for it too)."""
        lookup = self._ws.get("of")
        return (lookup(check_id(conv)) if lookup is not None else None) is None

    def allowed_for(self, conv: object) -> list[Path]:
        """What the model's file tools may reach in the app's private folder (folderguard.py): `me/`, THIS chat's folder, and the notes of
        THIS chat's workspace (`rules.md`, `progress.md`, `notes.md`, `notes/`, `history/`, the `WORKSPACE.md` view). Not another chat, not another
        workspace, not `workspace.json`, `folders.json`, `schedule/`, `index/`, `cache/`, `trash/`, `migrations/` or the database. A chat that has no
        workspace yet gets `me/` and its own folder only. Which of these may be WRITTEN is jobguard.py's rule."""
        paths = [self.me, self.chat(conv)]
        ws = self.workspace_of(conv)
        if ws is not None:
            base = self.workspace(ws)
            paths += [base / name for name in (*WORKSPACE_NOTE_FILES, "notes", "history", WORKSPACE_VIEW)]
        return paths

    # --- migration ---

    def migrate_chat(self, conv: object) -> list[str]:
        """Move one chat's `notebooks/<chat>` and `episodes/<chat>` into `chats/<chat>/` by rename, leave a link at the old
        path, and return what was done. Idempotent. Never overwrites: when both places hold a folder, nothing moves."""
        conv = check_id(conv)
        if conv in self._moved:
            return []
        with self._lock:
            if conv in self._moved:
                return []
            done: list[str] = []
            complete = True
            for legacy, name in ((self.legacy_notebooks, "notebook"), (self.legacy_episodes, "episodes")):
                if legacy is None:
                    continue
                old, new = legacy / conv, self.chat(conv) / name
                if old.is_symlink() or not old.is_dir():
                    continue
                if new.exists():
                    complete = False
                    log.warning("not moving %s into %s: that folder already exists; the old one stays in use", old, new)
                    continue
                try:
                    new.parent.mkdir(parents=True, exist_ok=True)
                    os.rename(old, new)  # one disk: atomic, nothing is copied
                except OSError as error:
                    complete = False
                    log.warning("could not move %s into %s (%s); the old folder stays in use", old, new, error)
                    continue
                try:
                    os.symlink(os.path.relpath(new, old.parent), old)  # relative, so the link survives the data folder being moved
                except OSError:
                    pass
                done.append(f"{legacy.name}/{conv} -> chats/{conv}/{name}")
            if complete:
                self._moved.add(conv)  # a skipped move is tried again at the next open
            return done

    def ensure_me(self) -> list[str]:
        """Copy the old `memory/rules.md` and `memory/progress.md` into `me/` (never over a file already there), and leave a
        note beside the old files saying where the live copy is. The old files stay as a backup."""
        copied: list[str] = []
        old = self.legacy_memory
        if old is None or not old.is_dir() or (old / MOVED_NOTE).exists():
            return copied  # done once: a file the person later deletes from me/ is not brought back
        for name in ME_FILES:
            source, target = old / name, self.me / name
            if source.is_file() and not target.exists():
                self.me.mkdir(parents=True, exist_ok=True)
                temp = target.with_name(target.name + ".tmp")
                temp.write_bytes(source.read_bytes())
                os.replace(temp, target)  # a crash leaves no half file that would look final
                copied.append(name)
        if copied:
            note = old / MOVED_NOTE
            if not note.exists():
                note.write_text(f"These notes moved. The live copies are in {self.me}. These files are kept as a backup and are no longer read.\n", encoding="utf-8")
        return copied
