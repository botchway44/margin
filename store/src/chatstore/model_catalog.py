"""Pinned catalog of default models for zero-setup first run."""
from __future__ import annotations

import json
import math
import os
import urllib.error
import urllib.parse
import urllib.request
from dataclasses import dataclass
from pathlib import Path


GB = 1024**3
LADDER = ("small", "medium", "large", "xl")  # tiers that can be the default chat model, smallest first
MARGIN = 2_000_000_000  # decimal 2 GB of room kept free on top of what is downloaded, so the numbers equal the plan's examples
SUMMARY_MIN_RAM = 16 * GB
# Under this much memory the chat weights, the summary weights and the two context caches must all fit in the 55% the chat model is held to
# (macOS lets the GPU wire only about two thirds of a small Mac's memory). From here up the GPU limit leaves room, so the plain rule applies.
SUMMARY_TIGHT_RAM = 20 * GB
CACHE_ALLOWANCE = 2_000_000_000  # decimal bytes for the two context caches; file sizes are decimal bytes, memory is GiB bytes, both compared as plain bytes
TIGHT_SHARE = 0.70  # a model plus its cache allowance may use up to this share of memory and still be chosen, with a warning (docs/plans/change-model.md 3.4)
TIGHT_WORDS = "Tight: replies may be slow"
UNREADABLE_WORDS = "Margin could not read this Mac's memory, disk or chip, so it cannot suggest a model."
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
    role: str  # "chat", "summary" or "embedding" (the meaning-search model: never a chat model, never in the ladder)
    tier: str  # small / medium / large / xl (the default ladder), alt (the full list only), summary, embedding
    repo: str
    license: str
    context: int
    files: tuple[CatalogFile, ...]  # shards in order; llama-server loads the rest from shard 1
    drafter: CatalogFile | None = None  # the model's own speed-up drafter (mtp*.gguf) from the SAME repo, bound to it (change-model.md 3.3); None = the model has none
    vision: CatalogFile | None = None  # the model's own vision file (mmproj*.gguf) from the same repo; None = none

    @property
    def bytes(self) -> int:
        return sum(f.bytes for f in self.files)

    @property
    def download_bytes(self) -> int:
        """Everything one download fetches: the model and its own drafter and vision file (the fit rule uses `bytes`; the disk check uses this)."""
        return self.bytes + sum(f.bytes for f in (self.drafter, self.vision) if f is not None)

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


def _test_setting(name: str) -> str:
    """A test-only setting (MARGIN_CATALOG_FILE, MARGIN_DOWNLOAD_BASE): honoured only when MARGIN_TEST=1, so a real run of the store can download a
    small fake model from a local server. Never read in a normal start."""
    return os.environ.get(name, "") if os.environ.get("MARGIN_TEST") == "1" else ""


def _optional_file(raw: dict[str, object] | None) -> CatalogFile | None:
    if raw is None:
        return None
    name, size, digest = raw["name"], raw["bytes"], raw["sha256"]
    if not (isinstance(name, str) and isinstance(size, int) and isinstance(digest, str)):
        raise ValueError("A drafter or vision entry needs a name, bytes and sha256.")
    return CatalogFile(name, size, digest)


def _load() -> tuple[CatalogEntry, ...]:
    data = json.loads((Path(_test_setting("MARGIN_CATALOG_FILE") or Path(__file__).with_name("model_catalog.json"))).read_text(encoding="utf-8"))
    return tuple(
        CatalogEntry(
            id=r["id"], label=r["label"], role=r["role"], tier=r["tier"], repo=r["repo"], license=r["license"],
            context=r["context"],
            files=tuple(CatalogFile(f["name"], f["bytes"], f["sha256"]) for f in r["files"]),
            drafter=_optional_file(r.get("drafter")), vision=_optional_file(r.get("vision")),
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
    base = _test_setting("MARGIN_DOWNLOAD_BASE")
    if base.startswith(("http://127.0.0.1:", "http://localhost:")):  # a local test server only; downloads.check_url allows nothing else over http
        return f"{base.rstrip('/')}/{name or entry.file}"
    return f"https://huggingface.co/{entry.repo}/resolve/main/{name or entry.file}"


def fits(e: CatalogEntry, ram_bytes: float) -> bool:
    """True when the model fits in 55% of the memory."""
    return e.bytes <= 0.55 * ram_bytes


def fit_band(e: CatalogEntry, ram_bytes: float) -> str:
    """"good" (at most 55% of memory: the only band that can be suggested), "tight" (with the cache allowance at most 70%: can be chosen, replies may be slow)
    or "too-big". The twin of fitBand in desktop/firstrun/choose.js; tests/models/test_model_fit_bands.py runs both against one table of machines."""
    return band_of_bytes(e.bytes, ram_bytes)


def band_of_bytes(size_bytes: int, ram_bytes: float) -> str:
    """`fit_band` for a size in bytes: the model switch knows the bytes of the files it will load (for a size the caller already measured), not a catalog entry. The size is the model's own bytes: the 2,000,000,000-byte allowance stands for its drafter, vision file and cache."""
    if size_bytes <= 0.55 * ram_bytes:
        return "good"
    return "tight" if size_bytes + CACHE_ALLOWANCE <= TIGHT_SHARE * ram_bytes else "too-big"


def has_room(e: CatalogEntry, free_disk_bytes: float, already_have: int = 0) -> bool:
    """True when there is room for what is still to download plus the 2 GB margin."""
    return free_disk_bytes >= (e.download_bytes - already_have) + MARGIN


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
    reason: str  # ok | disk | no-room | too-small | unsupported | unreadable
    need_more: int
    summary_skipped: bool  # the summary model would be offered but there is no disk for it
    message: str


def wants_summary(ram_bytes: float, pick: CatalogEntry, helper: CatalogEntry | None) -> bool:
    """The helper is offered from 16 GB, and not when the chat model is the small one (two models would not fit).

    Under 20 GB it is offered only when chat weights + summary weights + a 2 GB cache allowance fit in 55% of memory: a 16 GB Mac keeps the chat model alone."""
    if ram_bytes < SUMMARY_MIN_RAM or pick.tier == "small":
        return False
    if ram_bytes >= SUMMARY_TIGHT_RAM:
        return True
    return helper is not None and pick.bytes + helper.bytes + CACHE_ALLOWANCE <= 0.55 * ram_bytes


def _reading(value: object, allow_zero: bool) -> bool:
    """A usable measurement: a finite number, above zero for memory, zero or more for free disk. Never guessed."""
    if isinstance(value, bool) or not isinstance(value, (int, float)) or not math.isfinite(value):
        return False
    return value >= 0 if allow_zero else value > 0


def usable_reading(value: object, allow_zero: bool) -> bool:
    """A usable measurement (see _reading): public for the switch's memory and disk checks."""
    return _reading(value, allow_zero)


def choose(ram_bytes: float | None, free_disk_bytes: float | None, have_bytes: dict[str, int] | None = None, arch: str | None = None) -> Choice:
    """The twin of desktop/firstrun/choose.js: the same catalog, the same rule, the same answer for the same Mac.

    A missing, NaN or negative memory or disk reading, or an unknown chip, is refused ("unreadable"), never guessed.
    """
    have = have_bytes or {}
    if not _reading(ram_bytes, False) or not _reading(free_disk_bytes, True) or not isinstance(arch, str) or not arch:
        return Choice(None, None, "unreadable", 0, False, UNREADABLE_WORDS)
    assert ram_bytes is not None and free_disk_bytes is not None
    if arch != "arm64":
        return Choice(None, None, "unsupported", 0, False, UNSUPPORTED_WORDS)
    ladder = [e for tier in LADDER for e in CATALOG if e.tier == tier]
    candidates = [e for e in ladder if fits(e, ram_bytes)]
    if not candidates:
        return Choice(None, None, "too-small", 0, False, "")
    helper = next((e for e in CATALOG if e.role == "summary"), None)

    def remaining(e: CatalogEntry) -> float:
        return e.download_bytes - have.get(e.id, 0)

    roomy = [e for e in candidates if has_room(e, free_disk_bytes, have.get(e.id, 0))]
    if not roomy:
        # what the person would download if they had the room: the suggested model plus the helper, plus the margin
        want = candidates[-1]
        total = remaining(want) + (remaining(helper) if helper is not None and wants_summary(ram_bytes, want, helper) else 0) + MARGIN
        return Choice(None, None, "no-room", max(0, round(total - free_disk_bytes)), False, "")
    pick = roomy[-1]
    offered = helper is not None and wants_summary(ram_bytes, pick, helper)
    both = offered and helper is not None and free_disk_bytes >= remaining(pick) + remaining(helper) + MARGIN
    return Choice(pick, helper if both else None, "ok" if pick is candidates[-1] else "disk", 0, offered and not both, "")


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