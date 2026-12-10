"""Writes a chat's messages into its notebook, in order, through `Notebook.sync` only, after clearing a stale `written.json` (called by `notebook_restore.restore`, under its per-chat lock)."""

from __future__ import annotations

import json
from pathlib import Path

from .notebook import Notebook

VALID_ROLES: frozenset[str] = frozenset(("user", "assistant", "tool", "system"))


def rebuild(nb: Notebook, conv: str, messages: list[dict]) -> dict[str, int]:
    """Sync `messages` (oldest first) into an empty log in chunks. -> {expected, written, added}."""
    valid: list[dict] = []
    seen: set[str] = set()
    for m in messages:
        if not isinstance(m, dict):
            continue
        mid = m.get("id")
        if not isinstance(mid, str):
            continue
        if mid in seen:
            continue
        if m.get("role") not in VALID_ROLES:
            continue
        seen.add(mid)
        valid.append(m)

    folder: Path = nb.dirs.notebook(conv)

    log_path: Path = folder / "log.jsonl"
    written_path: Path = folder / "written.json"
    if not log_path.exists():
        written_path.unlink(missing_ok=True)

    result: dict = nb.sync(conv, valid, limit=len(valid))  # ONE pass: every sync re-reads the log and rewrites the index, so chunks were quadratic

    return {"expected": len(valid), "written": len(nb.logged_ids(conv)), "added": result["added"]}
