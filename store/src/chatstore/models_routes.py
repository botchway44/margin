"""GET /api/models: what is installed on this Mac and which model is running (docs/plans/change-model.md 3.9). The switch POSTs are in model_switch_routes.py.

`{active, installed: [entry...], summary, switch, replying}`:
- `installed`: the entries of models.json (models_installed.py), each `{id, label, source, files, bytes, verified, drafter?, vision?}`.
- `active`: `{id, model, drafter, vision}` for the model run.sh last started (it writes active-model.json just before llama-server), matched by file name; null when
  nothing is recorded yet. The store never infers it from a port.
- `summary`: `{file, present}` for the one global summary model, or null when none is set.
- `switch`: null, or `{state: pending|done|rolled-back, from, to, reason, sentence, seen}` of the last model change (model_switch.py).
- `replying`: true while the chat model is writing a reply (a busy slot); the page says "Switching stops it" before it asks.
Reading NEVER writes (no migration, no links, no repair): `refresh` runs at store start, and downloads record themselves. No path is returned, only file names.
"""

from __future__ import annotations

from collections.abc import Callable
from pathlib import Path

from . import model_env, models_migrate
from .firstrun_state import FirstRun, safe_name
from .model_switch import ModelSwitch
from .models_installed import Manifest, active_model


def refresh(data_dir: Path, server_env: Path | None = None) -> None:
    """Migrate an older install, repair a damaged models.json, then record the running model. Called once at store start; it never raises."""
    try:
        models_migrate.migrate(data_dir, server_env)
        Manifest(data_dir, server_env).repair()
        models_migrate.record_active(data_dir, server_env)
    except (OSError, ValueError):
        pass


def get(data_dir: Path, parts: list[str], switch: ModelSwitch | None = None, replying: Callable[[], bool] = lambda: False) -> tuple[int, dict]:
    if parts != ["api", "models"]:
        return 404, {"error": "no such page"}
    env = FirstRun(data_dir).server_env
    manifest = Manifest(data_dir, env)
    installed = manifest.entries()
    summary = model_env.read_keys(env, ("SUMMARY_FILE",)).get("SUMMARY_FILE")
    return 200, {
        "active": active_model(data_dir, installed),
        "installed": installed,
        "summary": {"file": summary, "present": (data_dir / "models-summary" / summary).is_file()} if summary and safe_name(summary) else None,
        "switch": switch.view() if switch is not None else None,
        "replying": replying(),
    }
