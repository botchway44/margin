"""Keep the running model in place before a download lands in models/ (docs/plans/change-model.md 3.1; run.sh picks the model by searching models/ when server.env names none).

A model found by that search has no MODEL_FILE. A download from Models (`use: false`) puts a NEW .gguf into the same folder, and the search (and the drafter and vision search
that follows it) could pick the new file at the next start, with no question and no way back. So BEFORE such a download starts, the running model is pinned by name:
MODEL_FILE, MTP_FILE and MMPROJ_FILE of what active-model.json says run.sh loaded, written the way a switch writes them (model_env, under the file locks, in the lock order
switch.json then server.env). server.env is not touched when it already names a model, when no model is running, or when the model comes from MODEL= or the old LM Studio path.
Takes file locks: it runs before the downloader's own lock is taken, never inside it.
"""

from __future__ import annotations

import json
import os
from pathlib import Path

from . import downloads_guard, model_env, sourcelog
from .firstrun_state import env_lock, safe_name

UNKNOWN_WORDS = "Margin cannot tell which model is running right now. Try again in a moment."
OUTSIDE_WORDS = "The model you are using is not in Margin's models folder, so Margin could not keep it in place while it downloads another one. Nothing was downloaded."
FAILED_WORDS = "Margin could not keep your current model in place while it downloads another one, so it did not start. Nothing was changed."


def _inside(models: Path, value: object) -> str | None:
    """The plain file name of `value` when it is a file directly inside the models folder, else None."""
    if not isinstance(value, str) or not value:
        return None
    path = Path(value) if os.path.isabs(value) else models / value
    name = path.name
    if not safe_name(name) or os.path.realpath(path.parent) != os.path.realpath(models) or not path.is_file():
        return None
    return name


def pin_running_model(data_dir: Path, server_env: Path) -> str | None:
    """None when nothing needed pinning or the running model is now pinned; else the plain sentence that refuses the download."""
    models = data_dir / "models"
    switch_file = data_dir / "switch.json"
    try:
        with env_lock(switch_file), env_lock(server_env):
            if downloads_guard.switch_pending(data_dir):
                return downloads_guard.SWITCH_WORDS
            if model_env.read_bound(server_env).get("MODEL_FILE") is not None:
                return None
            try:
                raw = json.loads((data_dir / "active-model.json").read_text(encoding="utf-8"))
            except FileNotFoundError:
                return None  # no model has been started: nothing runs, so nothing can be replaced
            except (OSError, ValueError):
                return UNKNOWN_WORDS
            if not isinstance(raw, dict):
                return UNKNOWN_WORDS
            if raw.get("modelSource") in ("env", "legacy") or not isinstance(raw.get("model"), str):
                return None  # MODEL= and the old LM Studio path win over the search: a new file in models/ changes nothing
            name = _inside(models, raw["model"])
            if name is None:
                sourcelog.write("downloads", "pin.outside")
                return OUTSIDE_WORDS
            model_env.restore_locked(server_env, {"MODEL_FILE": name, "MTP_FILE": _inside(models, raw.get("drafter")), "MMPROJ_FILE": _inside(models, raw.get("vision"))})
    except (OSError, ValueError):
        sourcelog.write("downloads", "pin.failed")
        return FAILED_WORDS
    sourcelog.write("downloads", "pin.ok")
    return None
