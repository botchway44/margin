"""Whether hybrid search is on, and where its model is (C-445). Default OFF.

Order: `MARGIN_SEARCH=fts` forces off; `MARGIN_SEARCH=hybrid` forces on; otherwise the pref `Margin.hybridSearch` = "1" turns it on; otherwise off.
Nothing in this feature may start a model process or a worker unless `search_enabled` is true.
"""

from __future__ import annotations

import os
from collections.abc import Mapping
from dataclasses import dataclass
from pathlib import Path

from .hybrid_vectors import Prefilter

SEARCH_ENV = "MARGIN_SEARCH"
PREF_KEY = "Margin.hybridSearch"
PREFILTER_ENV = "MARGIN_SEARCH_PREFILTER"
IDLE_SECONDS = 600.0
QUERY_BUDGET = 2.0  # a query that takes longer than this to embed is answered by the word search alone
DIMENSION = 384  # bge-small-en-v1.5


def search_enabled(pref: str | None, env: Mapping[str, str] | None = None) -> bool:
    mode = (os.environ if env is None else env).get(SEARCH_ENV, "").strip().lower()
    if mode == "fts":
        return False
    if mode == "hybrid":
        return True
    return pref == "1"


def prefilter_from_env(env: Mapping[str, str] | None = None) -> Prefilter | None:
    """APPROXIMATE search above 5,000 vectors. OFF by default: it is built but NOT verified. The M-split check of the benchmark (plan Q4, slice S6) must show
    under 1 point of recall lost before this may be on by default. `MARGIN_SEARCH_PREFILTER=1` turns it on for that check only."""
    return Prefilter() if (os.environ if env is None else env).get(PREFILTER_ENV, "").strip() == "1" else None


@dataclass(frozen=True)
class EmbeddingConfig:
    """The model file and its sha256 come from the caller (the download is slice S5). `url` is an already-running embedding server (tests, the benchmark)."""

    llama_server: str = "llama-server"
    model_path: Path | None = None
    model_sha256: str = ""
    url: str = ""
    idle_seconds: float = IDLE_SECONDS
    log_path: Path | None = None
    pid_path: Path | None = None
