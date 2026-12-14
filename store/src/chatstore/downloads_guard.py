"""What must be true before a model download starts (docs/plans/change-model.md 3.4, 3.6 and 6; downloads_api.py asks, models_catalog_routes.py shows the same words).

Each check answers a plain sentence (or None) and never a path, a key name or a log line. Nothing here writes a file.
- switch pending: a model change is under way, so nothing is downloaded behind it (the switch holds files the download could replace).
- memory unreadable or the model is Too big for this Mac (fit band, model_catalog.fit_band): refused. The memory is read by models_fit.ram_bytes.
- already installed (change mode): the entry is listed in models.json and its files are there.
- a file name that is already in use: the model running now, the one server.env starts next, either side of a pending switch, or a file another installed model lists.
  A file of the same name AND the same sha256 as one an installed model lists is shared, not replaced (it counts as downloaded). Any other file of that name is NEVER overwritten.
- free space (change mode; first run pauses instead): what is still to download plus 2 GB.
"""

from __future__ import annotations

from pathlib import Path

from . import models_fit, models_protect
from .downloads_items import MARGIN, Item
from .models_installed import Entry, Manifest

SWITCH_WORDS = "Margin is changing the chat model. Try again when it has finished."  # the one sentence: downloads_api.SWITCH_WORDS reads it from here
UNREADABLE_WORDS = "Margin could not read this Mac's memory, so it cannot tell whether this model fits."
TOO_BIG_WORDS = "This model needs more memory than this Mac has."
INSTALLED_WORDS = "That model is already on this Mac. Open it in Models to use it."
IN_USE_WORDS = "A file this model needs has the same name as one Margin is using, so Margin did not download it. Nothing was changed."
UNKNOWN_WORDS = "Margin cannot tell which model is running right now. Try again in a moment."
OTHER_WORDS = "A file this model needs has the same name as one that another installed model uses, so Margin did not download it. Nothing was changed."


def switch_pending(data_dir: Path) -> bool:
    return bool(models_protect.pending_switch(data_dir)[0] or models_protect.pending_switch(data_dir)[1])


def room_words(need: int, free: int) -> str:
    return f"Not enough free space. This needs {need / 1e9:.1f} GB free and you have {free / 1e9:.1f} GB. Free up some space and try again."


def _shared_sha(entries: list[Entry], name: str, sha256: str) -> bool:
    """True when an installed model lists this file name with exactly this checked sha256."""
    for entry in entries:
        digests = entry.get("sha256")
        if isinstance(digests, dict) and digests.get(name) == sha256:
            return True
        for key in ("drafter", "vision"):
            part = entry.get(key)
            if isinstance(part, dict) and part.get("name") == name and part.get("sha256") == sha256:
                return True
    return False


def collisions(data_dir: Path, server_env: Path, item: Item) -> tuple[str | None, set[str]]:
    """(a sentence when a file of this item may not be written, the names that are shared and already verified)."""
    models = data_dir / "models"
    present = [f for f in item.files if (item.folder / f.name).exists() or (item.folder / f.name).is_symlink()]
    if not present:
        return None, set()
    if models_protect.record_unreadable(data_dir):
        return UNKNOWN_WORDS, set()
    manifest = Manifest(data_dir, server_env)
    entries = manifest.entries()
    _, switch_files = models_protect.pending_switch(data_dir)
    # first run and "Choose another model" name this model in server.env anyway: the file server.env still names (a model that did not start, a shard that went missing) is the
    # SAME model's own, so it is not protected from its own download; the sha256 check decides what is kept. A running file, or one a pending switch holds, stays protected.
    upcoming = models_protect.next_keys(server_env, models) if not item.use else frozenset()
    protected = models_protect.running_keys(data_dir, models) | upcoming | frozenset().union(*(models_protect.keys_of(models, f) for f in switch_files))
    shared: set[str] = set()
    for f in present:
        listed = [e for e in entries if e["id"] != item.entry.id and f.name in models_protect.entry_names(e)]
        there = item.folder / f.name
        reuse = there.is_file() and not there.is_symlink() and _shared_sha(listed, f.name, f.sha256) and there.stat().st_size == f.bytes
        if reuse:
            shared.add(f.name)
        elif models_protect.keys_of(models, f.name) & protected:
            return IN_USE_WORDS, set()
        elif listed:
            return OTHER_WORDS, set()
    return None, shared


def refusal(data_dir: Path, server_env: Path, item: Item, ram: int | None, free: int) -> tuple[str | None, set[str]]:
    """The sentence that refuses this download, or None, and the shared files that need no fetch. Switch-pending is not here: it is a 409 (`switch_pending`)."""
    if ram is None:
        return UNREADABLE_WORDS, set()
    if models_fit.band_of(item.entry.bytes, ram) == "too-big":
        return TOO_BIG_WORDS, set()
    manifest = Manifest(data_dir, server_env)
    if not item.use:
        existing = next((e for e in manifest.entries() if e["id"] == item.entry.id), None)
        if existing is not None and all((data_dir / "models" / n).exists() for n in models_protect.entry_names(existing)):
            return INSTALLED_WORDS, set()
    problem, shared = collisions(data_dir, server_env, item)
    if problem is not None:
        return problem, set()
    if not item.use:
        remaining = item.total - sum(f.bytes for f in item.files if f.name in shared) - item.have()
        if free < remaining + MARGIN:
            return room_words(remaining + MARGIN, free), set()
    return None, shared


def keep_names(data_dir: Path, server_env: Path, item: Item) -> frozenset[str]:
    """The names of this item's files that a cancel must NOT delete: a file the running model, the next start or a pending switch uses, or one another installed model lists
    (a drafter or vision file two models share). Their half-written parts still go. When what is running cannot be read, every file is kept."""
    if models_protect.record_unreadable(data_dir):
        return frozenset(f.name for f in item.files)
    models = data_dir / "models"
    _, switch_files = models_protect.pending_switch(data_dir)
    protected = models_protect.running_keys(data_dir, models) | models_protect.next_keys(server_env, models) | frozenset().union(*(models_protect.keys_of(models, f) for f in switch_files))
    listed = {n for e in Manifest(data_dir, server_env).entries() if e["id"] != item.entry.id for n in models_protect.entry_names(e)}
    return frozenset(f.name for f in item.files if f.name in listed or models_protect.keys_of(models, f.name) & protected)
