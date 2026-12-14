"""Which model files must never be deleted, and which entry a running file belongs to (docs/plans/change-model.md 3.5).

A file is named three ways and they do not always agree: by the name in models.json (`My_Model.gguf`, a link Margin made), by the path run.sh was given and wrote into
active-model.json (the real file somewhere else, or the link), and by the name in server.env (the case a person typed, on a Mac whose disk ignores case). So a file is
compared by every form of it: its name with the case folded and the real path it points to (links followed), also with the case folded. Two files are "the same" when
ANY form matches. Wrongly refusing a delete costs a sentence; wrongly deleting the model that is running costs the person their model.
"""

from __future__ import annotations

import json
import os
from pathlib import Path

from . import model_env
from .models_installed import Entry

Keys = frozenset[str]


def keys_of(models: Path, value: str) -> Keys:
    """Every form of one file: `value` is a name in the models folder or a full path."""
    path = Path(value) if os.path.isabs(value) else models / value
    return frozenset({Path(value).name.casefold(), os.path.realpath(path).casefold()})


def entry_names(entry: Entry) -> list[str]:
    """Every file name an entry holds: its shards, then its drafter and vision file."""
    files = entry["files"]
    out: list[str] = [f for f in files if isinstance(f, str)] if isinstance(files, list) else []
    for key in ("drafter", "vision"):
        part = entry.get(key)
        if isinstance(part, dict) and isinstance(part.get("name"), str):
            out.append(part["name"])
    return out


def _running(data_dir: Path) -> list[str]:
    """model, drafter and vision of the model run.sh last started (active-model.json): names or full paths, as it wrote them."""
    try:
        raw = json.loads((data_dir / "active-model.json").read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return []
    if not isinstance(raw, dict):
        return []
    return [v for v in (raw.get(k) for k in ("model", "drafter", "vision")) if isinstance(v, str) and v]


def record_unreadable(data_dir: Path) -> bool:
    """True when active-model.json is there but cannot be read as a record: what is running is then unknown, so nothing may be deleted."""
    path = data_dir / "active-model.json"
    if not path.exists():
        return False
    try:
        raw = json.loads(path.read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return True
    return not isinstance(raw, dict)


def running_keys(data_dir: Path, models: Path) -> Keys:
    return frozenset().union(*(keys_of(models, v) for v in _running(data_dir)))


def next_keys(server_env: Path, models: Path) -> Keys:
    """The files run.sh would start next: MODEL_FILE, MTP_FILE and MMPROJ_FILE of server.env."""
    return frozenset().union(*(keys_of(models, v) for v in model_env.read_bound(server_env).values()))


def uses(models: Path, entry: Entry, keys: Keys) -> bool:
    """True when ANY file of the entry is one of `keys`."""
    return any(keys_of(models, name) & keys for name in entry_names(entry))


def holds(models: Path, entry: Entry, keys: Keys) -> bool:
    """True when the entry's FIRST file (the one llama-server is started with) is one of `keys`: the entry is the one named."""
    names = entry_names(entry)
    return bool(names) and bool(keys_of(models, names[0]) & keys)


def pending_switch(data_dir: Path) -> tuple[set[str], list[str]]:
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
