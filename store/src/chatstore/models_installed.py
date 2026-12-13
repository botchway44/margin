"""models.json: the models installed on this Mac (docs/plans/change-model.md 3.5).

`{version, entries: [{id, label, source, files, bytes, verified, sha256?, drafter?, vision?}]}` in the data folder, written whole and renamed into place.
- source `catalog`: written when the last file of a download passes its sha256 (verified true).
- source `own`: "Use a model file I already have" (a link in models/; verified false).
- source `found`: what run.sh loaded when nothing chose it, or what an older install already used (verified false).
`files` are the shard names in order (shard 1 first: it is MODEL_FILE). `drafter` and `vision` are `{name, bytes}` (+ `sha256` when it was checked).
A file that is damaged in any way is REBUILT from a scan of models/ and the keys in server.env, never trusted (log line `manifest.rebuilt`).
"""

from __future__ import annotations

import json
import re
from pathlib import Path

from . import model_env, sourcelog
from .firstrun_state import SHARD, safe_name, write_atomic

VERSION = 1
SOURCES = ("catalog", "own", "found")
Entry = dict[str, object]
_NOT_CHAT = re.compile(r"^(mmproj|mtp)|-draft", re.IGNORECASE)


def shards_of(first_name: str, folder: Path) -> list[str]:
    """`first_name` and, when it is shard 1 of N, the other shards in order (only names that exist in `folder`)."""
    match = SHARD.fullmatch(first_name)
    if match is None or int(match["n"]) != 1 or int(match["m"]) < 2:
        return [first_name]
    total = int(match["m"])
    names = [f"{match['stem']}-{n:05d}-{match['of']}-{total:05d}{match['ext']}" for n in range(1, total + 1)]
    return [n for n in names if (folder / n).is_file()] or [first_name]


def size_of(folder: Path, names: list[str]) -> int:
    """The bytes of these files (links followed); a missing one counts as 0."""
    total = 0
    for name in names:
        try:
            total += (folder / name).stat().st_size
        except OSError:
            pass
    return total


def _part(raw: object) -> bool:
    return isinstance(raw, dict) and safe_name(raw.get("name")) and isinstance(raw.get("bytes"), int) and not isinstance(raw.get("bytes"), bool)


def _valid(raw: object) -> bool:
    if not isinstance(raw, dict):
        return False
    files = raw.get("files")
    return (isinstance(raw.get("id"), str) and bool(raw["id"]) and isinstance(raw.get("label"), str) and raw.get("source") in SOURCES
            and isinstance(files, list) and bool(files) and all(safe_name(f) for f in files) and isinstance(raw.get("bytes"), int)
            and isinstance(raw.get("verified"), bool) and all(raw.get(k) is None or _part(raw.get(k)) for k in ("drafter", "vision")))


def make_entry(ident: str, label: str, source: str, folder: Path, files: list[str], drafter: dict[str, object] | None = None,
               vision: dict[str, object] | None = None, verified: bool = False, sha256: dict[str, str] | None = None) -> Entry:
    entry: Entry = {"id": ident, "label": label, "source": source, "files": files, "bytes": size_of(folder, files), "verified": verified}
    if sha256:
        entry["sha256"] = sha256
    if drafter:
        entry["drafter"] = drafter
    if vision:
        entry["vision"] = vision
    return entry


def part(folder: Path, name: str, sha256: str | None = None) -> dict[str, object]:
    out: dict[str, object] = {"name": name, "bytes": size_of(folder, [name])}
    if sha256:
        out["sha256"] = sha256
    return out


class Manifest:
    """models.json of one data folder."""

    def __init__(self, data_dir: Path, server_env: Path | None = None) -> None:
        self.data_dir = data_dir
        self.path = data_dir / "models.json"
        self.models = data_dir / "models"
        self.server_env = server_env or data_dir / "server.env"

    def exists(self) -> bool:
        return self.path.exists()

    def entries(self) -> list[Entry]:
        """The installed models. No file: none. A damaged file: rebuilt from a scan (and written back)."""
        if not self.path.exists():
            return []
        try:
            raw = json.loads(self.path.read_text(encoding="utf-8"))
            items = raw["entries"] if isinstance(raw, dict) and raw.get("version") == VERSION else None
            if isinstance(items, list) and all(_valid(i) for i in items) and len({i["id"] for i in items}) == len(items):
                return items
        except (OSError, ValueError, KeyError):
            pass
        rebuilt = self._scan()
        self.save(rebuilt)
        sourcelog.write("models", "manifest.rebuilt", entries=len(rebuilt))
        return rebuilt

    def save(self, entries: list[Entry]) -> None:
        write_atomic(self.path, (json.dumps({"version": VERSION, "entries": entries}, indent=2, sort_keys=True) + "\n").encode("utf-8"))

    def upsert(self, entry: Entry) -> None:
        """Add the entry, or replace the one with the same id."""
        items = [e for e in self.entries() if e["id"] != entry["id"]]
        self.save([*items, entry])

    def find_by_file(self, name: str) -> Entry | None:
        """The entry whose shard 1 is this file name."""
        return next((e for e in self.entries() if isinstance(e["files"], list) and e["files"][0] == name), None)

    def _scan(self) -> list[Entry]:
        """Every first-shard model in models/, as `found`; the model server.env names keeps its bound drafter and vision file."""
        bound = model_env.read_bound(self.server_env)
        out: list[Entry] = []
        try:
            names = sorted(p.name for p in self.models.iterdir() if p.is_file() and safe_name(p.name))
        except OSError:
            return out
        for name in names:
            shard = SHARD.fullmatch(name)
            if _NOT_CHAT.search(name) or (shard is not None and int(shard["n"]) != 1):
                continue
            drafter = part(self.models, bound["MTP_FILE"]) if bound.get("MODEL_FILE") == name and "MTP_FILE" in bound and (self.models / bound["MTP_FILE"]).is_file() else None
            vision = part(self.models, bound["MMPROJ_FILE"]) if bound.get("MODEL_FILE") == name and "MMPROJ_FILE" in bound and (self.models / bound["MMPROJ_FILE"]).is_file() else None
            out.append(make_entry(name[: -len(".gguf")], name[: -len(".gguf")], "found", self.models, shards_of(name, self.models), drafter, vision))
        return out
