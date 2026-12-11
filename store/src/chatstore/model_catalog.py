"""Pinned catalog of default models for zero-setup first run."""
from __future__ import annotations

import json
import urllib.error
import urllib.parse
import urllib.request
from dataclasses import dataclass


@dataclass(frozen=True)
class CatalogEntry:
    id: str
    label: str
    repo: str
    file: str
    bytes: int
    sha256: str
    license: str
    min_ram_gb: int
    context: int


CATALOG: tuple[CatalogEntry, ...] = (
    CatalogEntry(
        id="small",
        label="Qwen3 4B",
        repo="Qwen/Qwen3-4B-GGUF",
        file="Qwen3-4B-Q4_K_M.gguf",
        bytes=2497280256,
        sha256="7485fe6f11af29433bc51cab58009521f205840f5b4ae3a32fa7f92e8534fdf5",
        license="Apache-2.0",
        min_ram_gb=8,
        context=8192,
    ),
    CatalogEntry(
        id="medium",
        label="Qwen3 8B",
        repo="Qwen/Qwen3-8B-GGUF",
        file="Qwen3-8B-Q4_K_M.gguf",
        bytes=5027783488,
        sha256="d98cdcbd03e17ce47681435b5150e34c1417f50b5c0019dd560e4882c5745785",
        license="Apache-2.0",
        min_ram_gb=16,
        context=16384,
    ),
    CatalogEntry(
        id="large",
        label="Qwen3 14B",
        repo="Qwen/Qwen3-14B-GGUF",
        file="Qwen3-14B-Q4_K_M.gguf",
        bytes=9001752960,
        sha256="500a8806e85ee9c83f3ae08420295592451379b4f8cf2d0f41c15dffeb6b81f0",
        license="Apache-2.0",
        min_ram_gb=24,
        context=32768,
    ),
    CatalogEntry(
        id="xl",
        label="Qwen3 30B A3B",
        repo="Qwen/Qwen3-30B-A3B-GGUF",
        file="Qwen3-30B-A3B-Q4_K_M.gguf",
        bytes=18556685824,
        sha256="0d003f6662faee786ed5da3e31b29c978de5ae5d275c8794c606a7f3c01aa8f5",
        license="Apache-2.0",
        min_ram_gb=36,
        context=32768,
    ),
)


def entry(model_id: str) -> CatalogEntry | None:
    """The catalog entry with this id, or None."""
    for e in CATALOG:
        if e.id == model_id:
            return e
    return None


def url(entry: CatalogEntry) -> str:
    """Where the file is downloaded from: https, huggingface.co only."""
    return f"https://huggingface.co/{entry.repo}/resolve/main/{entry.file}"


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