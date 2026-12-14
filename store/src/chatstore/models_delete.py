"""POST /api/models/delete {id}: take one installed model off this Mac (docs/plans/change-model.md 3.5).

- Refused, with a sentence, for the model that is running (active-model.json), for one that has ANY file the running model or server.env will start next (MODEL_FILE, MTP_FILE,
  MMPROJ_FILE) uses (compared in every form of the name, models_protect.py), for either side of a switch that is still pending, and for one that is still downloading.
- source `catalog`: every part of the model goes: its shards, its drafter and its vision file, except a file another installed model also lists.
- a real file another entry's link points to stops the delete ("<label> still uses this file. Delete it first."); the model file goes last, so a failure keeps the model listed and a retry finishes.
- source `own` or `found`: only the LINK in models/ goes. The person's own file is never touched; a plain file someone put into models/ by hand is refused (Margin does not
  delete what it did not download).
- models.json is written through the manifest, under its lock, never by the page. Answers `{freedBytes}` (0 for a link).
The log line `models delete` carries the id, the bytes and the outcome: never a path or a file name.
"""

from __future__ import annotations

import json
import os
from pathlib import Path

from . import models_protect, sourcelog
from .downloads_api import DownloadManager
from .firstrun_state import env_lock, safe_name
from .models_installed import Entry, Manifest

MAX_BODY = 2_000
ACTIVE_WORDS = "This is the model Margin is using. Switch to another one first."
NEXT_WORDS = "Margin will start this model the next time it opens. Choose another model first."
DOWNLOADING_WORDS = "This model is still downloading. Cancel the download first."
NOT_FOUND_WORDS = "That model is not installed."
PART_WORDS = "A file of this model is used by the model Margin is using. Switch to another one first."
SWITCH_WORDS = "Margin is changing models right now. Try again when it has finished."
STUCK_WORDS = "Margin could not delete all of this model's files. Close anything that is using them and try again."
UNKNOWN_WORDS = "Margin cannot tell which model is running right now. Try again in a moment."
BUSY_WORDS = "Margin is busy with its model files right now. Try again in a moment."
LIST_WORDS = "The files were deleted, but Margin could not update its list. Close Models and open it again."
MANUAL_WORDS = "Margin does not delete a file you put in its models folder yourself. Delete it in Finder, then reopen Models."


def _downloading(manager: DownloadManager | None, ident: object) -> bool:
    """Asked BEFORE any file lock is taken: a finishing download holds the manager's lock and then waits for the file locks, so delete must never do it the other way round."""
    if manager is None:
        return False
    chat = manager.status().get("chat")
    return isinstance(chat, dict) and chat.get("id") == ident and chat.get("state") in ("queued", "downloading", "paused", "checking")


def _switch_keys(data_dir: Path) -> tuple[set[str], list[str]]:
    """The ids and file names of a switch that is still pending (switch.json, written by the model switch): the model it started from AND the one it goes to.
    A failed switch puts the old file names back, so the old model must still be there until the switch has ended. Nothing pending gives nothing."""
    try:
        raw = json.loads((data_dir / "switch.json").read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return set(), []
    if not isinstance(raw, dict) or raw.get("state") != "pending":
        return set(), []
    ids: set[str] = set()
    files: list[str] = []
    for side in ("from", "to"):
        part = raw.get(side)
        if not isinstance(part, dict):
            continue
        if isinstance(part.get("id"), str):
            ids.add(part["id"])
        keys = part.get("keys")
        if isinstance(keys, dict):
            files.extend(v for v in keys.values() if isinstance(v, str) and v)
    return ids, files


def _refusal(data_dir: Path, server_env: Path, entry: Entry, models: Path) -> str | None:
    """Why this model must stay, or None. A file is compared in every form it can be named in (models_protect.py), and ANY file of the entry that is protected stops the delete."""
    if models_protect.record_unreadable(data_dir):
        return UNKNOWN_WORDS
    running = models_protect.running_keys(data_dir, models)
    if models_protect.holds(models, entry, running):
        return ACTIVE_WORDS
    if models_protect.uses(models, entry, running):
        return PART_WORDS
    upcoming = models_protect.next_keys(server_env, models)
    if models_protect.uses(models, entry, upcoming):
        return NEXT_WORDS
    ids, files = _switch_keys(data_dir)
    if entry["id"] in ids or models_protect.uses(models, entry, frozenset().union(*(models_protect.keys_of(models, f) for f in files))):
        return SWITCH_WORDS
    return None


def _still_uses(models: Path, entry: Entry, others: list[Entry], path: Path, name: str, first: bool) -> str | None:
    """The label of another entry that depends on this REAL file, or None. A link is not asked (removing a link never touches its target). A file another entry lists
    under the same name is that entry's own and is kept without a word; a link of another entry that points at this file would be left dangling, so it stops the delete."""
    for other in others:
        names = models_protect.entry_names(other)
        if name in names:
            if first:
                return str(other["label"])
            continue
        for n in names:
            link = models / n
            if link.is_symlink() and os.path.realpath(link) == os.path.realpath(path):
                return str(other["label"])
    return None


def remove_files(models: Path, entry: Entry, others: list[Entry]) -> tuple[int, list[str], str | None]:
    """Deletes what the entry owns. Returns (bytes freed, the file names removed, a sentence or None). Nothing outside `models/` is ever touched.
    Every file is checked BEFORE any is removed: one that may not go stops the whole delete with nothing changed. The model file (shard 1) goes LAST, so a failure part
    way leaves the model listed and a retry finishes the job (a missing file is skipped). A file another entry lists is kept; a real file another entry's link points to
    is refused with that entry's name. A file that cannot be removed is reported in words, never as a crash."""
    names = models_protect.entry_names(entry)
    plan: list[tuple[str, Path, int]] = []
    for index, name in enumerate(names):
        path = models / name
        if not safe_name(name) or not (path.is_symlink() or path.exists()):
            continue
        if path.is_symlink():
            if any(name in models_protect.entry_names(o) for o in others):
                continue  # a link another entry lists too: theirs as much as ours
            plan.append((name, path, 0))
            continue
        if entry["source"] != "catalog":
            return 0, [], MANUAL_WORDS
        user = _still_uses(models, entry, others, path, name, index == 0)
        if user is not None:
            return 0, [], f"{user} still uses this file. Delete it first."
        if any(name in models_protect.entry_names(o) for o in others):
            continue
        plan.append((name, path, path.stat().st_size))
    plan.sort(key=lambda item: item[0] == names[0])  # the model file last
    freed = 0
    removed: list[str] = []
    for name, path, size in plan:
        try:
            path.unlink()
        except FileNotFoundError:
            continue
        except OSError:
            return freed, removed, STUCK_WORDS
        freed += size
        removed.append(name)
    return freed, removed, None


def delete(data_dir: Path, ident: str, manager: DownloadManager | None, server_env: Path | None = None) -> tuple[int, dict[str, object]]:
    if _downloading(manager, ident):  # before any file lock (see _downloading)
        sourcelog.write("models", "delete", id=ident, ok=0, why="in-use")
        return 409, {"error": DOWNLOADING_WORDS}
    manifest = Manifest(data_dir, server_env)
    try:
        return _delete_locked(data_dir, ident, manifest)
    except OSError:  # a lock that was never free, a file that could not be read: said in words, never a crash
        sourcelog.write("models", "delete", id=ident, ok=0, why="busy")
        return 409, {"error": BUSY_WORDS}


def _delete_locked(data_dir: Path, ident: str, manifest: Manifest) -> tuple[int, dict[str, object]]:
    # The same order the model switch takes its locks in (switch.json, then server.env, then models.json): the check and the unlink are ONE step, so a switch that
    # starts a moment later finds the model gone or finds it refused, and a rollback never puts back the name of a file that was deleted in between.
    with env_lock(data_dir / "switch.json"), env_lock(manifest.server_env), env_lock(manifest.path):
        entries = manifest.entries()
        entry = next((e for e in entries if e["id"] == ident), None)
        if entry is None:
            return 404, {"error": NOT_FOUND_WORDS}
        refused = _refusal(data_dir, manifest.server_env, entry, manifest.models)
        if refused is not None:
            sourcelog.write("models", "delete", id=ident, ok=0, why="in-use")
            return 409, {"error": refused}
        freed, removed, problem = remove_files(manifest.models, entry, [e for e in entries if e["id"] != ident])
        if problem is not None:  # nothing was removed, or the model file is still there: the model stays listed and a retry finishes
            sourcelog.write("models", "delete", id=ident, ok=0, why="not-ours" if problem == MANUAL_WORDS else "stuck", bytes=freed)
            return 409, {"error": problem}
        if manifest.status() == "ok":  # a newer Margin's file or a damaged one is never overwritten here: the next start repairs it
            try:
                manifest.save([e for e in entries if e["id"] != ident])
            except OSError:
                sourcelog.write("models", "delete", id=ident, ok=0, why="list", bytes=freed)
                return 409, {"error": LIST_WORDS}
    sourcelog.write("models", "delete", id=ident, ok=1, bytes=freed)
    return 200, {"freedBytes": freed}


def post(data_dir: Path, action: str, raw: bytes, manager: DownloadManager | None, server_env: Path | None = None) -> tuple[int, dict[str, object]]:
    """POST /api/models/<action>; today only `delete`. The body is checked here, at the edge."""
    if action != "delete":
        return 404, {"error": "no such page"}
    try:
        body = json.loads(raw or b"{}")
    except json.JSONDecodeError:
        return 400, {"error": "Send the request as JSON."}
    ident = body.get("id") if isinstance(body, dict) else None
    if not isinstance(ident, str) or not ident:
        return 400, {"error": "Say which model to delete."}
    return delete(data_dir, ident, manager, server_env)
