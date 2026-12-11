"""Pinned catalog of default models for zero-setup first run."""
from __future__ import annotations

import json
import urllib.error
import urllib.parse
import urllib.request
from dataclasses import dataclass
from pathlib import Path


GB = 1024**3
LADDER = ("small", "medium", "large", "xl")  # tiers that can be the default chat model, smallest first
HEADROOM = 2 * GB
SUMMARY_MIN_RAM = 16 * GB
UNSUPPORTED_WORDS = "Margin needs a Mac with Apple silicon (M1 or newer). Intel Macs are not supported."


@dataclass(frozen=True)
class CatalogFile:
    name: str
    bytes: int
    sha256: str


@dataclass(frozen=True)
class CatalogEntry:
    id: str
    label: str
    role: str  # "chat" or "summary"
    tier: str  # small / medium / large / xl (the default ladder), alt (screen B only), summary
    repo: str
    license: str
    min_ram_gb: int
    context: int
    files: tuple[CatalogFile, ...]  # shards in order; llama-server loads the rest from shard 1

    @property
    def bytes(self) -> int:
        return sum(f.bytes for f in self.files)

    @property
    def file(self) -> str:
        """The one file of a single-file entry (the downloader still fetches one file at a time)."""
        if len(self.files) != 1:
            raise ValueError("That model comes in several files.")
        return self.files[0].name

    @property
    def sha256(self) -> str:
        if len(self.files) != 1:
            raise ValueError("That model comes in several files.")
        return self.files[0].sha256


def _load() -> tuple[CatalogEntry, ...]:
    data = json.loads(Path(__file__).with_name("model_catalog.json").read_text(encoding="utf-8"))
    return tuple(
        CatalogEntry(
            id=r["id"], label=r["label"], role=r["role"], tier=r["tier"], repo=r["repo"], license=r["license"],
            min_ram_gb=r["min_ram_gb"], context=r["context"],
            files=tuple(CatalogFile(f["name"], f["bytes"], f["sha256"]) for f in r["files"]),
        )
        for r in data["entries"]
    )


CATALOG: tuple[CatalogEntry, ...] = _load()


def entry(model_id: str) -> CatalogEntry | None:
    """The catalog entry with this id, or None."""
    for e in CATALOG:
        if e.id == model_id:
            return e
    return None


def url(entry: CatalogEntry, name: str | None = None) -> str:
    """Where a file is downloaded from: https, huggingface.co only (the entry's only file unless a name is given)."""
    return f"https://huggingface.co/{entry.repo}/resolve/main/{name or entry.file}"


def fits(e: CatalogEntry, ram_bytes: int) -> bool:
    """True when the model fits in 55% of the memory."""
    return e.bytes <= 0.55 * ram_bytes


def has_room(e: CatalogEntry, free_disk_bytes: int, already_have: int = 0) -> bool:
    """True when there is room for what is still to download plus 2 GiB of headroom."""
    return free_disk_bytes >= (e.bytes - already_have) + HEADROOM


def context_for(ram_bytes: int) -> int:
    if ram_bytes < 12 * GB:
        return 8192
    if ram_bytes < 20 * GB:
        return 16384
    return 32768


@dataclass(frozen=True)
class Choice:
    pick: CatalogEntry | None
    summary: CatalogEntry | None
    reason: str  # ok | disk | no-room | too-small | unsupported
    need_more: int
    summary_skipped: bool  # the summary model would be offered but there is no disk for it
    message: str


def wants_summary(ram_bytes: int, pick: CatalogEntry) -> bool:
    """The helper is offered from 16 GB, and not when the chat model is the small one (two models would not fit)."""
    return ram_bytes >= SUMMARY_MIN_RAM and pick.tier != "small"


def choose(ram_bytes: int, free_disk_bytes: int, have_bytes: dict[str, int] | None = None, arch: str = "arm64") -> Choice:
    """The twin of desktop/firstrun/choose.js: the same catalog, the same rule, the same answer for the same Mac."""
    have = have_bytes or {}
    if arch != "arm64":
        return Choice(None, None, "unsupported", 0, False, UNSUPPORTED_WORDS)
    ladder = [e for tier in LADDER for e in CATALOG if e.tier == tier]
    candidates = [e for e in ladder if fits(e, ram_bytes)]
    if not candidates:
        return Choice(None, None, "too-small", 0, False, "")
    roomy = [e for e in candidates if has_room(e, free_disk_bytes, have.get(e.id, 0))]
    if not roomy:
        smallest = candidates[0]
        need = max(0, (smallest.bytes - have.get(smallest.id, 0)) + HEADROOM - free_disk_bytes)
        return Choice(None, None, "no-room", need, False, "")
    pick = roomy[-1]
    summary = next((e for e in CATALOG if e.role == "summary"), None)
    offered = summary is not None and wants_summary(ram_bytes, pick)
    both = offered and summary is not None and free_disk_bytes >= (pick.bytes - have.get(pick.id, 0)) + (summary.bytes - have.get(summary.id, 0)) + HEADROOM
    return Choice(pick, summary if both else None, "ok" if pick is candidates[-1] else "disk", 0, offered and not both, "")


_HF_API = "https://huggingface.co/api/models"


class SearchError(Exception):
    """The Hugging Face search failed; the message is plain words."""


@dataclass(frozen=True)
class SearchResult:
    """A model found by search, with all of its GGUF files (sorted)."""

    id: str
    label: str
    repo: str
    files: tuple[str, ...]
    downloads: int


def search(query: str, limit: int = 20) -> list[SearchResult]:
    """Search Hugging Face for GGUF models matching the query, sorted by downloads.

    The API only lists a model's files when asked to expand them
    (expand[]=siblings), so that parameter is always sent. Each result carries
    every .gguf file in the repo (sorted); repos without one are skipped.
    """
    if not query or not query.strip():
        raise ValueError("Enter a search term.")
    params = urllib.parse.urlencode([
        ("search", query.strip()),
        ("filter", "gguf"),
        ("sort", "downloads"),
        ("limit", limit),
        ("expand[]", "siblings"),
    ])
    api_url = f"{_HF_API}?{params}"
    try:
        req = urllib.request.Request(api_url, headers={"User-Agent": "Margin/1.0"})
        with urllib.request.urlopen(req, timeout=15) as resp:
            body = json.loads(resp.read())
    except (urllib.error.URLError, OSError) as exc:
        raise SearchError(f"Network error during search: {exc}") from exc
    except json.JSONDecodeError as exc:
        raise SearchError("The search response could not be read.") from exc
    results: list[SearchResult] = []
    for item in body:
        repo = item.get("modelId") or item.get("id") or item.get("_id", "")
        siblings = item.get("siblings", [])
        gguf_files = sorted(s["rfilename"] for s in siblings if s.get("rfilename", "").endswith(".gguf"))
        if not gguf_files:
            continue
        results.append(SearchResult(
            id=repo,
            label=repo.split("/")[-1] if "/" in repo else repo,
            repo=repo,
            files=tuple(gguf_files),
            downloads=item.get("downloads", 0),
        ))
    results.sort(key=lambda r: r.downloads, reverse=True)
    return results