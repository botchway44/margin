"""'Where we were', built from the notebook log with no model: the last requests, the tools used since, the last
answer, the open tasks, and the tail of the index. Meant to be read first after a compaction or a restart."""

from __future__ import annotations

import json

MAX_CHARS = 3000


def _clip(text: str, limit: int) -> str:
    line = " ".join(text.split())
    return line if len(line) <= limit else line[: limit - 1] + "…"


def _tool_names(entry: dict) -> list[str]:
    try:
        calls = json.loads(entry.get("toolCalls") or "[]")
    except ValueError:
        return []
    return [str(c.get("function", {}).get("name", "?")) for c in calls if isinstance(c, dict)]


def build_resume(entries: list[dict], index: str, open_tasks: list[dict]) -> str:
    if not entries:
        return "The notebook is empty: nothing has been written down in this chat yet."
    asked = [e for e in entries if e["role"] == "user" and not e.get("synthetic")]
    last3 = asked[-3:]
    since_at = entries.index(last3[0]) if last3 else 0
    counts: dict[str, int] = {}
    for e in entries[since_at:]:
        for name in _tool_names(e):
            counts[name] = counts.get(name, 0) + 1
    answer = next((e for e in reversed(entries) if e["role"] == "assistant" and e.get("text")), None)
    tasks = [t for t in open_tasks if t.get("status") in ("todo", "doing", "input")]
    tail = [line for line in index.splitlines() if line and line[0].isdigit()][-8:]
    pages = max(e["page"] for e in entries)

    parts = [f"Where we were ({pages} pages in the notebook):", "", "The person's last requests, oldest first:"]
    parts += [f"- (page {e['page']}) {_clip(e['text'], 300) or '(kept private)'}" for e in last3] or ["- (none)"]
    parts += ["", "Tools used since: " + (", ".join(f"{n} x{c}" for n, c in sorted(counts.items())) or "none")]
    parts += ["", "Your last answer (page %d): %s" % (answer["page"], _clip(answer["text"], 600)) if answer else "Your last answer: none yet"]
    if tasks:
        parts += ["", "Open tasks:"] + [f"- [{t['status']}] {_clip(str(t.get('title', '')), 100)}" + (f" ({_clip(str(t['note']), 100)})" if t.get("note") else "") for t in tasks[:8]]
    parts += ["", "The last pages (page | when | asked | tools). Open one with notebook_read:"] + [_clip(line, 160) for line in tail]
    text = "\n".join(parts)
    return text if len(text) <= MAX_CHARS else text[: MAX_CHARS - 1] + "…"
