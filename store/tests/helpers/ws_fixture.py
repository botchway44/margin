"""A data folder shaped like the real one (docs/plans/workspaces.md section 2): same folder names and shapes, invented contents.

Everything lives in a throwaway folder the test gives. Nothing here ever looks at ~/.margin.
"""

from __future__ import annotations

import hashlib
import json
import os
import sqlite3
from dataclasses import dataclass
from pathlib import Path

from chatstore.db import Store
from chatstore.workspaces_plan import legacy_folder_dir

CS_ONE = "11111111-1111-4111-8111-111111111111"  # two chats on the same outside folder (CS329Z)
CS_TWO = "22222222-2222-4222-8222-222222222222"
OLD_NAME = "33333333-3333-4333-8333-333333333333"  # a cwd inside the data folder through the old name
OWN_FOLDER = "44444444-4444-4444-8444-444444444444"  # a cwd inside the data folder, current name
PLAIN = "55555555-5555-4555-8555-555555555555"  # no folder; has a notebook and episodes at the old places
EMPTY = "66666666-6666-4666-8666-666666666666"  # no folder at all, nothing on disk
TASK = "task-t1a2b3c4"
JOB_MINE = "j-836addf0"  # made in CS_ONE
JOB_FREE = "j-ca7c4a00"  # made in no chat
RUN_MINE = f"sched-{JOB_MINE}-1700000000000"
RUN_FREE = f"sched-{JOB_FREE}-1700000001000"
RUN_LOST = "sched-j-deadbeef-1700000002000"  # its job is not in jobs.json
ORPHAN_RUN = "sched-j-ca7c4a00-1699999999999"  # has a notebook folder but no conversation
ORPHANS = ["77777777-7777-4777-8777-777777777777", "88888888-8888-4888-8888-888888888888"]
NOTES_TEXT = "# Working notes\n\nGoal: keep the folder notes. NOTES-MARKER-4471\n"


@dataclass(frozen=True)
class Fixture:
    root: Path
    outside: Path  # the CS329Z folder (outside the data folder)
    notes_folder: Path  # the folder the old folder notes belong to (nobody's cwd)
    alias: Path  # the old data-folder name, a link to root


def sha(path: Path) -> str:
    return hashlib.sha256(path.read_bytes()).hexdigest()


def tree_hash(root: Path, skip: tuple[str, ...] = ("migrations", "store.lock")) -> str:
    """One hash over every directory, file (bytes) and link (target) under root, except the migration's own record and the lock.

    The folder the fixture was made in (root's parent) is written as <BASE> inside file text and link targets, so two copies made in different
    places compare equal."""
    base = str(root.parent).encode()
    entries: list[str] = []
    for current, dirs, files in os.walk(root, followlinks=False):
        here = Path(current)
        rel = here.relative_to(root)
        if rel == Path("."):
            dirs[:] = [d for d in dirs if d not in skip]
        dirs.sort()
        for name in list(dirs):
            full = here / name
            if full.is_symlink():
                entries.append(f"l:{full.relative_to(root)}:{os.readlink(full).replace(str(root.parent), '<BASE>')}")
                dirs.remove(name)
            else:
                entries.append(f"d:{full.relative_to(root)}")
        for name in sorted(files):
            full = here / name
            if (rel == Path(".") and name in skip) or name.startswith("chats.db"):
                continue  # the database is compared by its documents (conversations), not by its bytes
            if full.is_symlink():
                entries.append(f"l:{full.relative_to(root)}:{os.readlink(full).replace(str(root.parent), '<BASE>')}")
            else:
                entries.append(f"f:{full.relative_to(root)}:{hashlib.sha256(full.read_bytes().replace(base, b'<BASE>')).hexdigest()}")
    return hashlib.sha256("\n".join(sorted(entries)).encode()).hexdigest()


def conversations(root: Path, normalize: bool = True) -> dict[str, dict]:
    db = sqlite3.connect(f"file:{root / 'chats.db'}?mode=ro", uri=True)
    try:
        return {r[0]: json.loads(r[1].replace(str(root.parent), "<BASE>") if normalize else r[1]) for r in db.execute("SELECT id, data FROM docs WHERE tbl='conversations'")}
    finally:
        db.close()


def write(path: Path, text: str) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(text, encoding="utf-8")


def make_data(base: Path) -> Fixture:
    root = base / "data"
    outside = base / "Documents" / "CS329Z"
    notes_folder = base / "Documents" / "Github" / "llama-ui-lab"
    alias = base / "old-name"
    for folder in (outside, notes_folder):
        folder.mkdir(parents=True)
    root.mkdir()
    os.symlink(root, alias)
    store = Store(str(root / "chats.db"))
    convs = [
        {"id": CS_ONE, "name": "Week 1", "lastModified": 1000, "cwd": str(outside)},
        {"id": CS_TWO, "name": "Week 2", "lastModified": 2000, "cwd": str(outside)},
        {"id": OLD_NAME, "name": "Old name", "lastModified": 3000, "cwd": f"{alias}/chats/{OLD_NAME}"},
        {"id": OWN_FOLDER, "name": "Own folder", "lastModified": 4000, "cwd": str(root / "chats" / OWN_FOLDER / "work")},
        {"id": PLAIN, "name": "Plain", "lastModified": 5000},
        {"id": EMPTY, "name": "Empty", "lastModified": 6000},
        {"id": TASK, "name": "A task", "lastModified": 7000},
        {"id": RUN_MINE, "name": "Run", "lastModified": 8000, "scheduledRun": {"job": JOB_MINE}},
        {"id": RUN_FREE, "name": "Run free", "lastModified": 9000, "scheduledRun": {"job": JOB_FREE}},
        {"id": RUN_LOST, "name": "Run lost", "lastModified": 9500, "scheduledRun": {"job": "j-deadbeef"}},
    ]
    store.put("conversations", convs)
    store.put("messages", [{"id": "m1", "convId": CS_ONE, "timestamp": 1, "role": "user", "type": "text", "parent": None, "content": "hi"}])
    store.close()
    write(root / "prefs.json", json.dumps({"Margin.theme": "dark"}))
    write(root / "workspace.json", json.dumps({"current": None, "saved": None, "recent": [str(notes_folder), str(outside)]}))
    write(root / "schedule" / "jobs.json", json.dumps([
        {"id": JOB_MINE, "name": "Mine", "prompt": "p", "schedule": "every day", "created": 1, "parent": CS_ONE},
        {"id": JOB_FREE, "name": "Free", "prompt": "p", "schedule": "every day", "created": 2, "parent": None},
    ]))
    # the chat folders, as the store left them
    write(root / "chats" / CS_ONE / "rules.md", "chat rules\n")
    write(root / "chats" / CS_ONE / "work" / "answer.txt", "42\n")
    write(root / "chats" / CS_ONE / "jobs" / JOB_MINE / "job.json", '{"id": "j-836addf0"}')
    write(root / "chats" / CS_ONE / "jobs" / JOB_MINE / "runs" / "1700000000000.json", '{"status": "ok"}')
    write(root / "chats" / CS_ONE / "jobs" / JOB_MINE / "runs" / "1700000000000" / "rules.md", "run rules\n")
    write(root / "me" / "jobs" / JOB_FREE / "job.json", '{"id": "j-ca7c4a00"}')
    write(root / "me" / "jobs" / JOB_FREE / "runs" / "1700000001000.json", '{"status": "ok"}')
    write(root / "me" / "rules.md", "me rules\n")
    write(root / "chats" / OWN_FOLDER / "work" / "mine.txt", "own work\n")
    for orphan in ORPHANS:
        (root / "chats" / orphan).mkdir(parents=True)
    # the old places (memory v2 slice 3a not applied yet)
    write(root / "notebooks" / PLAIN / "log.jsonl", '{"id": "m1"}\n')
    write(root / "notebooks" / PLAIN / "pages" / "0001.md", "# Page 1\n")
    write(root / "episodes" / PLAIN / "episode-01.transcript.md", "# episode\n")
    write(root / "episodes" / PLAIN / "outputs" / "Ab3dE.txt", "saved output\n")
    write(root / "notebooks" / CS_TWO / "log.jsonl", '{"id": "m2"}\n')
    write(root / "notebooks" / RUN_MINE / "log.jsonl", '{"id": "r1"}\n')
    write(root / "notebooks" / ORPHAN_RUN / "log.jsonl", '{"id": "gone"}\n')
    write(root / "memory" / "rules.md", "old rules\n")
    # the folder notes of a folder no chat uses
    notes = legacy_folder_dir(root / "workspaces", notes_folder)
    write(notes / "NOTES.md", NOTES_TEXT)
    write(notes / "notes" / "history" / "NOTES-20261201-100000-episode-01.md", "# an older copy\n")
    (notes / "work").mkdir(parents=True)
    write(root / "outputs" / "pool1.txt", "pool\n")
    return Fixture(root, outside, notes_folder, alias)
