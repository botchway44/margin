"""POST /api/models/delete {id}: take one installed model off this Mac (docs/plans/change-model.md 3.5).

- Refused, with a sentence, for the model that is running (active-model.json), for the one server.env will start next (MODEL_FILE), and for one that is still downloading.
- source `catalog`: every part of the model goes: its shards, its drafter and its vision file, except a file another installed model also lists.
- source `own` or `found`: only the LINK in models/ goes. The person's own file is never touched; a plain file someone put into models/ by hand is refused (Margin does not
  delete what it did not download).
- models.json is written through the manifest, under its lock, never by the page. Answers `{freedBytes}` (0 for a link).
The log line `models delete` carries the id, the bytes and the outcome: never a path or a file name.
"""

from __future__ import annotations

import json
from pathlib import Path

from . import model_env, sourcelog
from .downloads_api import DownloadManager
from .firstrun_state import env_lock, safe_name
from .models_installed import Entry, Manifest

MAX_BODY = 2_000
ACTIVE_WORDS = "This is the model Margin is using. Switch to another one first."
NEXT_WORDS = "Margin will start this model the next time it opens. Choose another model first."
DOWNLOADING_WORDS = "This model is still downloading. Cancel the download first."
NOT_FOUND_WORDS = "That model is not installed."
MANUAL_WORDS = "Margin does not delete a file you put in its models folder yourself. Delete it in Finder, then reopen Models."


def _names(entry: Entry) -> list[str]:
    """Every file name an entry holds: its shards, then its drafter and vision file."""
    files = entry["files"]
    out: list[str] = [f for f in files if isinstance(f, str)] if isinstance(files, list) else []
    for key in ("drafter", "vision"):
        part = entry.get(key)
        if isinstance(part, dict) and isinstance(part.get("name"), str):
            out.append(part["name"])
    return out


def _running_file(data_dir: Path) -> str | None:
    """The model file run.sh last started, from active-model.json; None when there is no record."""
    try:
        raw = json.loads((data_dir / "active-model.json").read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return None
    model = raw.get("model") if isinstance(raw, dict) else None
    return Path(model).name if isinstance(model, str) else None


def _downloading(manager: DownloadManager | None, entry: Entry) -> bool:
    if manager is None:
        return False
    chat = manager.status().get("chat")
    return isinstance(chat, dict) and chat.get("id") == entry["id"] and chat.get("state") in ("queued", "downloading", "paused", "checking")


def _refusal(data_dir: Path, server_env: Path, manager: DownloadManager | None, entry: Entry) -> str | None:
    first = entry["files"][0] if isinstance(entry["files"], list) and entry["files"] else None
    if first == _running_file(data_dir):
        return ACTIVE_WORDS
    if first == model_env.read_keys(server_env, ("MODEL_FILE",)).get("MODEL_FILE"):
        return NEXT_WORDS
    if _downloading(manager, entry):
        return DOWNLOADING_WORDS
    return None


def _remove_files(models: Path, entry: Entry, others: list[Entry]) -> tuple[int, str | None]:
    """Deletes what the entry owns. Returns (bytes freed, a refusal sentence or None). Nothing outside `models/` is ever touched."""
    kept = {name for other in others for name in _names(other)}
    freed = 0
    for name in _names(entry):
        path = models / name
        if not safe_name(name) or name in kept or not (path.is_symlink() or path.exists()):
            continue
        if entry["source"] != "catalog":
            if not path.is_symlink():
                return freed, MANUAL_WORDS
            path.unlink()
            continue
        freed += path.stat().st_size if not path.is_symlink() else 0
        path.unlink()
    return freed, None


def delete(data_dir: Path, ident: str, manager: DownloadManager | None, server_env: Path | None = None) -> tuple[int, dict[str, object]]:
    manifest = Manifest(data_dir, server_env)
    with env_lock(manifest.path):
        entries = manifest.entries()
        entry = next((e for e in entries if e["id"] == ident), None)
        if entry is None:
            return 404, {"error": NOT_FOUND_WORDS}
        refused = _refusal(data_dir, manifest.server_env, manager, entry)
        if refused is not None:
            sourcelog.write("models", "delete", id=ident, ok=0, why="in-use")
            return 409, {"error": refused}
        freed, manual = _remove_files(manifest.models, entry, [e for e in entries if e["id"] != ident])
        if manual is not None:
            sourcelog.write("models", "delete", id=ident, ok=0, why="not-ours")
            return 409, {"error": manual}
        if manifest.status() == "ok":  # a newer Margin's file or a damaged one is never overwritten here: the next start repairs it
            manifest.save([e for e in entries if e["id"] != ident])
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
