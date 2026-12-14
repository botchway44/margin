"""GET /api/models/catalog: what can be downloaded (models_catalog_routes.py). GET /api/models: what is installed on this Mac and which model is running; POST /api/models/delete (docs/plans/change-model.md 3.9). The switch POSTs are in model_switch_routes.py.

`{active, installed: [entry...], summary, switch, replying}`:
- `installed`: the entries of models.json (models_installed.py), each `{id, label, source, files, bytes, verified, drafter?, vision?, band}` (`band`: good, tight or too-big for this Mac's memory, null when it cannot be read; models_fit.py).
- `active`: `{id, model, drafter, vision, chosen}` for the model run.sh last started (it writes active-model.json just before llama-server), matched by file name; null when
  nothing is recorded yet. The store never infers it from a port. `chosen` is true when server.env's MODEL_FILE names it (the person chose it), false when run.sh found it.
- `summary`: `{file, present}` for the one global summary model, or null when none is set.
- `switch`: null, or `{state: pending|done|rolled-back, from, to, reason, sentence, seen}` of the last model change (model_switch.py).
- `replying`: true while the chat model is writing a reply (a busy slot); the page says "Switching stops it" before it asks.
Reading NEVER writes (no migration, no links, no repair): `refresh` runs at store start, and downloads record themselves. No path is returned, only file names.
"""

from __future__ import annotations

import json
from collections.abc import Callable
from pathlib import Path

from . import model_env, models_catalog_routes, models_delete, models_fit, models_migrate, models_protect
from .downloads_api import DownloadManager
from .firstrun_state import FirstRun, safe_name
from .model_switch import ModelSwitch
from .models_installed import Entry, Manifest


def refresh(data_dir: Path, server_env: Path | None = None) -> None:
    """Migrate an older install, repair a damaged models.json, then record the running model. Called once at store start; it never raises."""
    try:
        models_migrate.migrate(data_dir, server_env)
        Manifest(data_dir, server_env).repair()
        models_migrate.record_active(data_dir, server_env)
    except (OSError, ValueError):
        pass


def _active(data_dir: Path, installed: list[Entry], server_env: Path) -> dict[str, object] | None:
    try:
        raw = json.loads((data_dir / "active-model.json").read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return None
    if not isinstance(raw, dict) or not isinstance(raw.get("model"), str):
        return None
    name = Path(raw["model"]).name
    models = data_dir / "models"
    running = models_protect.keys_of(models, raw["model"])
    entry = next((e for e in installed if models_protect.holds(models, e, running)), None)  # by every form of the file name: a found model's link may be named differently
    chosen = model_env.read_keys(server_env, ("MODEL_FILE",)).get("MODEL_FILE") == name
    out: dict[str, object] = {"id": entry["id"] if entry else None, "model": name, "chosen": chosen}
    for key in ("drafter", "vision"):
        value = raw.get(key)
        out[key] = Path(value).name if isinstance(value, str) else None
    return out


def _next(data_dir: Path, installed: list[dict[str, object]], server_env: Path) -> list[dict[str, object]]:
    """Each entry with `next`: true when server.env names a file of it for the next start (so the page does not offer Delete)."""
    models = data_dir / "models"
    upcoming = models_protect.next_keys(server_env, models)
    return [{**e, "next": models_protect.uses(models, e, upcoming)} for e in installed]


def get(data_dir: Path, parts: list[str], switch: ModelSwitch | None = None, replying: Callable[[], bool] = lambda: False, manager: DownloadManager | None = None) -> tuple[int, dict]:
    if parts == ["api", "models", "catalog"]:  # what can be downloaded, with its fit and what it brings (models_catalog_routes.py)
        return models_catalog_routes.get(data_dir, manager)
    if parts != ["api", "models"]:
        return 404, {"error": "no such page"}
    env = FirstRun(data_dir).server_env
    manifest = Manifest(data_dir, env)
    installed = manifest.entries()
    summary = model_env.read_keys(env, ("SUMMARY_FILE",)).get("SUMMARY_FILE")
    return 200, {
        "active": _active(data_dir, installed, env),
        "installed": _next(data_dir, models_fit.annotate(installed, models_fit.ram_bytes()), env),
        "summary": {"file": summary, "present": (data_dir / "models-summary" / summary).is_file()} if summary and safe_name(summary) else None,
        "switch": switch.view() if switch is not None else None,
        "replying": replying(),
    }


def post(data_dir: Path, action: str, raw: bytes, manager: DownloadManager | None, server_env: Path | None = None) -> tuple[int, dict]:
    """POST /api/models/delete {id} (models_delete.py). The page token is checked by server.py, which also refuses it on the read channel."""
    return models_delete.post(data_dir, action, raw, manager, server_env)
