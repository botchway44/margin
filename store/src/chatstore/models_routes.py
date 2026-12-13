"""GET /api/models: what is installed on this Mac and which model is running (docs/plans/change-model.md 3.9; later slices add the POSTs).

`{active, installed: [entry...], summary, switch}`:
- `installed`: the entries of models.json (models_installed.py), each `{id, label, source, files, bytes, verified, drafter?, vision?}`.
- `active`: `{id, model, drafter, vision}` for the model run.sh last started (it writes active-model.json just before llama-server), matched by file name; null when
  nothing is recorded yet. The store never infers it from a port.
- `summary`: `{file, present}` for the one global summary model, or null when none is set.
- `switch`: always null until the switch exists (S4).
Reading NEVER writes (no migration, no links, no repair): `refresh` runs at store start, and downloads record themselves. No path is returned, only file names.
"""

from __future__ import annotations

import json
from pathlib import Path

from . import model_env, models_migrate
from .firstrun_state import FirstRun, safe_name
from .models_installed import Entry, Manifest


def refresh(data_dir: Path, server_env: Path | None = None) -> None:
    """Migrate an older install, repair a damaged models.json, then record the running model. Called once at store start; it never raises."""
    try:
        models_migrate.migrate(data_dir, server_env)
        Manifest(data_dir, server_env).repair()
        models_migrate.record_active(data_dir, server_env)
    except (OSError, ValueError):
        pass


def _active(data_dir: Path, installed: list[Entry]) -> dict[str, object] | None:
    try:
        raw = json.loads((data_dir / "active-model.json").read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return None
    if not isinstance(raw, dict) or not isinstance(raw.get("model"), str):
        return None
    name = Path(raw["model"]).name
    entry = next((e for e in installed if isinstance(e["files"], list) and e["files"][0] == name), None)
    out: dict[str, object] = {"id": entry["id"] if entry else None, "model": name}
    for key in ("drafter", "vision"):
        value = raw.get(key)
        out[key] = Path(value).name if isinstance(value, str) else None
    return out


def get(data_dir: Path, parts: list[str]) -> tuple[int, dict]:
    if parts != ["api", "models"]:
        return 404, {"error": "no such page"}
    env = FirstRun(data_dir).server_env
    manifest = Manifest(data_dir, env)
    installed = manifest.entries()
    summary = model_env.read_keys(env, ("SUMMARY_FILE",)).get("SUMMARY_FILE")
    return 200, {
        "active": _active(data_dir, installed),
        "installed": installed,
        "summary": {"file": summary, "present": (data_dir / "models-summary" / summary).is_file()} if summary and safe_name(summary) else None,
        "switch": None,
    }
