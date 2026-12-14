"""GET /api/models/catalog: the models Margin can download, each with what the person needs to choose (docs/plans/change-model.md 3.2, 3.3 and 3.9).

`{entries, suggestion, summary, ram, free}`:
- `entries`: every chat model in the catalog, smallest first: `{id, label, tier, bytes, downloadBytes, band, room, installed, downloading, words, drafter, vision}`.
  `bytes` is the model (the number the fit rule uses); `downloadBytes` also counts the drafter and the vision file it brings, which are downloaded and checked WITH it
  (`drafter` and `vision` are `{name, bytes}` or null). `band` is good, tight or too-big (model_catalog.fit_band, the rule the first-run chooser uses), null when this Mac's
  memory cannot be read. `words` is the one short line to show: why it cannot be chosen, or "Tight: replies may be slow", or "".
- `suggestion`: the id the first-run rule would suggest for this Mac, or null.
- `summary`: the ONE global summary model: `{id, label, bytes, state: installed|downloading|available|unavailable, words}`. It is offered from 16 GB of memory.
- `ram` and `free` are bytes, or null when unreadable. Reading never writes.
Nothing here is a path: names and sizes only.
"""

from __future__ import annotations

import platform
import shutil
from pathlib import Path

from . import downloads_guard, model_catalog, model_env, models_fit
from .downloads_api import DownloadManager
from .models_installed import Manifest

TOO_BIG = "Needs more memory than this Mac has."
NO_ROOM = "Not enough free space for this one."
HAVE = "Already on this Mac."
SMALL_MAC = "This Mac does not have enough memory for the summary model."


def _free(folder: Path) -> int | None:
    probe = folder
    while not probe.exists() and probe != probe.parent:
        probe = probe.parent
    try:
        return shutil.disk_usage(probe).free
    except OSError:
        return None


def _part(raw: model_catalog.CatalogFile | None) -> dict[str, object] | None:
    return {"name": raw.name, "bytes": raw.bytes} if raw is not None else None


def _downloading(manager: DownloadManager | None, ident: str) -> bool:
    if manager is None:
        return False
    status = manager.status()
    for item in (status, status.get("summary")):
        if isinstance(item, dict) and item.get("id") == ident and item.get("state") in ("queued", "downloading", "paused", "checking"):
            return True
    return False


def _entry(e: model_catalog.CatalogEntry, ram: int | None, free: int | None, installed: set[str], manager: DownloadManager | None) -> dict[str, object]:
    total = e.bytes + sum(f.bytes for f in (e.drafter, e.vision) if f is not None)
    band = models_fit.band_of(e.bytes, ram)
    room = free is not None and free >= total + model_catalog.MARGIN
    here = e.id in installed
    words = HAVE if here else TOO_BIG if band == "too-big" else NO_ROOM if not room else model_catalog.TIGHT_WORDS if band == "tight" else ""
    return {"id": e.id, "label": e.label, "tier": e.tier, "bytes": e.bytes, "downloadBytes": total, "band": band, "room": room, "installed": here,
            "downloading": _downloading(manager, e.id), "words": words, "drafter": _part(e.drafter), "vision": _part(e.vision)}


def _summary(data_dir: Path, ram: int | None, free: int | None, server_env: Path, manager: DownloadManager | None) -> dict[str, object] | None:
    helper = next((e for e in model_catalog.CATALOG if e.role == "summary"), None)
    if helper is None:
        return None
    name = model_env.read_keys(server_env, ("SUMMARY_FILE",)).get("SUMMARY_FILE")
    base: dict[str, object] = {"id": helper.id, "label": helper.label, "bytes": helper.bytes}
    if name and (data_dir / "models-summary" / name).is_file():
        return {**base, "state": "installed", "words": "Set up."}
    if _downloading(manager, helper.id):
        return {**base, "state": "downloading", "words": "Downloading."}
    if ram is None or ram < model_catalog.SUMMARY_MIN_RAM:
        return {**base, "state": "unavailable", "words": SMALL_MAC if ram is not None else downloads_guard.UNREADABLE_WORDS}
    if free is not None and free < helper.bytes + model_catalog.MARGIN:
        return {**base, "state": "unavailable", "words": NO_ROOM}
    return {**base, "state": "available", "words": ""}


def get(data_dir: Path, manager: DownloadManager | None, server_env: Path | None = None) -> tuple[int, dict[str, object]]:
    env = server_env or (manager.server_env if manager is not None else data_dir / "server.env")
    ram, free = models_fit.ram_bytes(), _free(data_dir / "models")
    installed = {str(e["id"]) for e in Manifest(data_dir, env).entries()}
    chat = sorted((e for e in model_catalog.CATALOG if e.role == "chat"), key=lambda e: e.bytes)
    pick = model_catalog.choose(ram, free, None, platform.machine()).pick
    return 200, {"entries": [_entry(e, ram, free, installed, manager) for e in chat], "suggestion": pick.id if pick is not None else None,
                 "summary": _summary(data_dir, ram, free, env, manager), "ram": ram, "free": free}
