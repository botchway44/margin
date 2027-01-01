"""The words of GET /api/search/hybrid/status that are not counts (C-445 S5): is the model file there, and why a model cannot be used. Words only, never any text."""

from __future__ import annotations

from collections.abc import Callable
from typing import TYPE_CHECKING

if TYPE_CHECKING:
    from .hybrid_indexer import HybridIndexer

NOT_DOWNLOADED = "model not downloaded"


def model_file_word(check: Callable[[], bool] | None) -> str:
    return "present" if check is not None and check() else "missing"


def unusable_reason(running: bool, refused: str, enabled: bool, pref_on: bool, model_file: Callable[[], bool] | None) -> str:
    """A few words for a model that cannot be used: the file is not the expected one or cannot be read (`refused`, from hybrid_args.py), or (with the search on) it is not downloaded.
    Empty when a model runs or nothing is wrong. A person who switched the search off is not told about a file."""
    if running:
        return ""
    if refused and (enabled or pref_on):
        return refused
    return NOT_DOWNLOADED if enabled and model_file_word(model_file) == "missing" else ""


def hybrid_status(indexer: HybridIndexer | None) -> dict[str, object]:
    """The body of GET /api/search/hybrid/status. No indexer (not built here): off, nothing queued or embedded."""
    if indexer is None:
        return {"mode": "off", "model": "missing", "queued_messages": 0, "queued_pages": 0, "embedded_messages": 0, "embedded_pages": 0, "waiting": None, "model_file": "missing", "skipped_pieces": 0, "reason": ""}
    return indexer.status()
