
import json
from pathlib import Path

from .notebook import Notebook, MAX_MESSAGES

VALID_ROLES: frozenset[str] = frozenset(("user", "assistant", "tool", "system"))


def rebuild(nb: Notebook, conv: str, messages: list[dict]) -> dict[str, int]:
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
    if not log_path.exists() and written_path.exists():
        written_path.unlink()

    total_added: int = 0
    for i in range(0, len(valid), MAX_MESSAGES):
        chunk: list[dict] = valid[i : i + MAX_MESSAGES]
        result: dict = nb.sync(conv, chunk)
        total_added += result["added"]

    entries: list[dict] = nb._entries(folder)

    return {"expected": len(valid), "written": len(entries), "added": total_added}
