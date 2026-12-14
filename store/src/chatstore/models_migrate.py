"""Bring an install made before models.json into it, and record what is installed (docs/plans/change-model.md 3.3 and 3.5).

Why this exists: until now run.sh paired the chat model with whichever `mtp*.gguf` and `mmproj*.gguf` sat in its folder. From now on a model set by
MODEL_FILE gets its drafter and vision file ONLY from MTP_FILE and MMPROJ_FILE. An install that already has MODEL_FILE and such a file beside it must
keep using it, so `migrate` runs once, before models.json exists, and writes down the SAME file the old search would have picked. After that the
binding is the record and nothing is guessed again.

- `migrate(data_dir)`: MODEL_FILE set and its file exists, no models.json yet: bind the drafter/vision found beside the model (server.env, one locked
  write) and write models.json with a `found` entry. Run by run.sh before the model starts (`python -m chatstore.models_migrate <data dir>`) and by the store at start.
- `record_active(data_dir)`: reads the `active-model.json` run.sh wrote just before it started llama-server and records that model as `found` if models.json
  does not list it. A model outside models/ is LINKED in (never copied or moved), so it can be chosen again later.
- `decide(data_dir)`: `bound` or `legacy`, what run.sh asks (see below).
- `record_catalog` / `record_own`: a finished download, and "a model file I already have".
Logs (`models`): ids and counts only, never a path.
"""

from __future__ import annotations

import json
import os
import sys
from pathlib import Path

from . import model_catalog, model_env, sourcelog
from .firstrun_state import SHARD, FirstRun, env_lock, has_gguf_magic, safe_name
from .models_installed import Entry, Manifest, make_entry, part, shards_of


def _beside(folder: Path, prefix: str) -> tuple[str | None, bool]:
    """The file run.sh's old search picks: the first `<prefix>*.gguf` in the folder in C order (`find | LC_ALL=C sort`: byte order of the name, case in the match ignored).
    Returns (name, unusable): `unusable` is True when that file exists but its name cannot be written to server.env (a space, a bracket, non-ASCII...)."""
    try:
        names = sorted(p.name for p in folder.iterdir() if p.name.lower().startswith(prefix) and p.name.lower().endswith(".gguf"))
    except OSError:
        return None, False
    if not names or not (folder / names[0]).exists():
        return None, False  # none, or a dangling link: run.sh then runs without it, as before
    return (names[0], False) if safe_name(names[0]) else (None, True)


def _label(name: str) -> tuple[str, str]:
    """(id, label) of a model file: the catalog's own when this is a catalog file, else the file name."""
    for e in model_catalog.CATALOG:
        if e.role == "chat" and e.files[0].name == name:
            return e.id, e.label
    return name[: -len(".gguf")], name[: -len(".gguf")]


def migrate(data_dir: Path, server_env: Path | None = None) -> bool:
    """True when a drafter or vision file was adopted. Idempotent: does nothing once models.json exists, or when MODEL_FILE is unset or points at nothing."""
    manifest = Manifest(data_dir, server_env)
    if manifest.exists():
        return False
    bound = model_env.read_bound(manifest.server_env)
    model = bound.get("MODEL_FILE")
    if model is None or not (manifest.models / model).is_file():
        return False
    found = [(bound[k], False) if k in bound else _beside(manifest.models, prefix) for k, prefix in (("MTP_FILE", "mtp"), ("MMPROJ_FILE", "mmproj"))]
    if any(unusable for _, unusable in found):
        # The file the old search used cannot be named in server.env. Nothing is written, so the old search keeps running and keeps using it (decide() says "legacy").
        sourcelog.write("models", "migrate.unusable_name", drafter=int(found[0][1]), vision=int(found[1][1]))
        return False
    drafter, vision = found[0][0], found[1][0]
    model_env.bind(manifest.server_env, model, drafter, vision)
    ident, label = _label(model)
    manifest.upsert(make_entry(ident, label, "found", manifest.models, shards_of(model, manifest.models),
                               part(manifest.models, drafter) if drafter else None, part(manifest.models, vision) if vision else None))
    sourcelog.write("models", "migrate.ok", drafter=int(drafter is not None), vision=int(vision is not None))
    return drafter is not None or vision is not None


def decide(data_dir: Path, server_env: Path | None = None, env_model: str | None = None) -> str:
    """`bound` when this model's drafter and vision file are the ones recorded for it (models.json is good and lists it); `legacy` otherwise, and the old search
    beside the model keeps running. An install from before models.json is migrated first. A model named only in the environment (not the file server.env
    names) is `legacy`: its neighbours are searched as before."""
    manifest = Manifest(data_dir, server_env)
    model = model_env.read_bound(manifest.server_env).get("MODEL_FILE")
    if model is None or (env_model and env_model != model):
        return "legacy"
    migrate(data_dir, server_env)
    return "bound" if manifest.binds(model) else "legacy"


def _link_in(manifest: Manifest, source: Path) -> str | None:
    """The name of `source` inside models/: itself when it already is there, else a new link (never a copy). None when it cannot be linked."""
    models = manifest.models.resolve()
    if source.resolve().parent == models or source.parent == manifest.models:
        return source.name if safe_name(source.name) else None
    models.mkdir(parents=True, exist_ok=True)
    name = source.name if (SHARD.fullmatch(source.name) and safe_name(source.name)) else FirstRun._link_name(models, source)
    link = models / name
    if not safe_name(name):
        return None
    if link.is_symlink() or link.exists():
        return name if link.resolve() == source.resolve() else None  # a name that already points somewhere else is never retargeted
    FirstRun._point(link, source.resolve())
    return name


def record_active(data_dir: Path, server_env: Path | None = None) -> None:
    """Record the model run.sh is loading (active-model.json) as `found` unless models.json already lists it."""
    manifest = Manifest(data_dir, server_env)
    try:
        raw = json.loads((data_dir / "active-model.json").read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return
    if not isinstance(raw, dict) or not isinstance(raw.get("model"), str):
        return
    model = Path(raw["model"])
    if not model.is_absolute() or not model.is_file() or not has_gguf_magic(model):
        return
    migrate(data_dir, server_env)  # an old install is brought over first, so what it used is bound before anything else is written
    if manifest.find_by_file(model.name) is not None:
        return
    name = _link_in(manifest, model)
    if name is None:
        return
    shard = SHARD.fullmatch(model.name)
    for sibling in (shards_of(model.name, model.parent) if shard else [])[1:]:
        _link_in(manifest, model.parent / sibling)
    extras: list[str | None] = []
    for key in ("drafter", "vision"):
        value = raw.get(key)
        extras.append(_link_in(manifest, Path(value)) if isinstance(value, str) and Path(value).is_absolute() and Path(value).is_file() else None)
    ident, label = _label(name)
    manifest.upsert(make_entry(ident, label, "found", manifest.models, shards_of(name, manifest.models),
                               part(manifest.models, extras[0]) if extras[0] else None, part(manifest.models, extras[1]) if extras[1] else None))
    sourcelog.write("models", "found.recorded", files=len(shards_of(name, manifest.models)), drafter=int(extras[0] is not None), vision=int(extras[1] is not None))


def record_catalog(data_dir: Path, entry: model_catalog.CatalogEntry, server_env: Path | None = None, *, bind: bool = True, verified: set[str] | None = None) -> bool:
    """A catalog download whose files all passed their sha256: installed, and (`bind`) named in server.env, the drafter and vision file only when they are on disk.

    `verified`: the names of the files that passed their sha256 in THIS download. When given, a drafter or vision file that is not in it is never recorded or bound (an
    unchecked extra is never used). Returns False when a file of the model is not there (nothing is recorded or bound), True otherwise. `bind=False` (a download from the Models screen) only lists the model: server.env and the running model are not touched."""
    manifest = Manifest(data_dir, server_env)
    migrate(data_dir, server_env)  # before MODEL_FILE changes: an older install's binding is recorded first
    names = [f.name for f in entry.files]

    def usable(extra: model_catalog.CatalogFile | None) -> model_catalog.CatalogFile | None:
        return extra if extra is not None and (manifest.models / extra.name).is_file() and (verified is None or extra.name in verified) else None

    manifest.server_env.parent.mkdir(parents=True, exist_ok=True)
    # The files are looked at under server.env's lock, the lock a delete holds while it removes them (models_delete.py: switch.json, server.env, models.json, in that order; this
    # takes the last two). A download that finished while a delete of the same model ran finds its file gone and records nothing, instead of naming a file that is not there.
    with env_lock(manifest.server_env):
        if not all((manifest.models / n).is_file() for n in names):
            sourcelog.write("models", "catalog.files_missing", id=entry.id)
            return False
        drafter, vision = usable(entry.drafter), usable(entry.vision)
        if bind:
            model_env.restore_locked(manifest.server_env, {"MODEL_FILE": names[0], "MTP_FILE": drafter.name if drafter else None, "MMPROJ_FILE": vision.name if vision else None})
        manifest.upsert(make_entry(entry.id, entry.label, "catalog", manifest.models, names, part(manifest.models, drafter.name, drafter.sha256 if verified is not None else None) if drafter else None,
                                   part(manifest.models, vision.name, vision.sha256 if verified is not None else None) if vision else None, True, {f.name: f.sha256 for f in entry.files}))
    sourcelog.write("models", "catalog.recorded", id=entry.id, files=len(names))
    return True


def record_own(data_dir: Path, names: list[str], server_env: Path | None = None) -> None:
    """"A model file I already have": the links in models/ (shard 1 first). It has no bound drafter or vision file."""
    manifest = Manifest(data_dir, server_env)  # the caller ran migrate() BEFORE MODEL_FILE changed (it would read the new file's neighbours as its own)
    model_env.bind(manifest.server_env, names[0], None, None)
    ident, label = names[0][: -len(".gguf")], names[0][: -len(".gguf")]
    manifest.upsert(make_entry(ident, label, "own", manifest.models, names))
    sourcelog.write("models", "own.recorded", files=len(names))


def main(argv: list[str]) -> int:
    """`python -m chatstore.models_migrate <data dir>`: what run.sh calls. Prints `bound` or `legacy` on stdout (the migration of an older install runs first) and
    exits 0, whatever happens: a failure here must never stop the model, it only keeps the old search."""
    if len(argv) != 2:
        print("usage: models_migrate <data folder>", file=sys.stderr)
        return 2
    env = os.environ.get("SERVER_ENV")
    answer = "legacy"
    try:
        answer = decide(Path(argv[1]), Path(env) if env else None, os.environ.get("MODEL_FILE") or None)
    except (OSError, ValueError) as error:
        print(f"model files: not recorded ({type(error).__name__}), using the search beside the model", file=sys.stderr)
    print(answer)
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv))
