"""A run log: what happened, as it happens, in one file you can watch.

    ~/.margin/logs/app-YYYY-MM-DD.jsonl    one JSON line per event from the chat app (this file)
    ~/.margin/logs/llama-server.log        llama-server's own output (run.sh keeps a copy)
    ~/.margin/logs/store.log               this store's own output (run.sh keeps a copy)

The chat app reports events: a request the model server refused, a compaction (start, done, failed), a tool
call blocked or asked about, a run stopped by the loop guard. `./logs.sh` follows these and the store's own
logs (sourcelog.py: scheduler.log, sandbox.log, browser.log, tools.log, summaries.log, updates.log).

PRIVACY: events carry metadata only (ids, sizes, roles, error messages from the server), never the text of a
chat. Long values are cut. Files older than 14 days are deleted.
"""

from __future__ import annotations

import json
import re
import time
from pathlib import Path

from . import traces

KIND = re.compile(r"^[a-z][a-z0-9_.-]{0,39}$")
MAX_VALUE_CHARS = 400
MAX_DEPTH = 3
KEEP_DAYS = 14


def _clean(value: object, depth: int = 0) -> object:
    if isinstance(value, str):
        return value if len(value) <= MAX_VALUE_CHARS else value[:MAX_VALUE_CHARS] + f"...[+{len(value) - MAX_VALUE_CHARS}]"
    if isinstance(value, (int, float, bool)) or value is None:
        return value
    if depth >= MAX_DEPTH:
        return "[too deep]"
    if isinstance(value, list):
        return [_clean(v, depth + 1) for v in value[:40]]
    if isinstance(value, dict):
        return {str(k)[:40]: _clean(v, depth + 1) for k, v in list(value.items())[:40]}
    return str(value)[:MAX_VALUE_CHARS]


def append(folder: Path, kind: str, conv_id: str | None, data: object, now: float | None = None) -> dict:
    if not isinstance(kind, str) or not KIND.match(kind):
        raise ValueError("bad event kind")
    if conv_id is not None and not re.match(r"^[A-Za-z0-9_-]{1,80}$", str(conv_id)):
        raise ValueError("bad conversation id")
    stamp = time.time() if now is None else now
    event = {"t": time.strftime("%Y-%m-%dT%H:%M:%S", time.localtime(stamp)), "kind": kind, "conv": conv_id, "data": _clean(data)}
    folder.mkdir(parents=True, exist_ok=True)
    path = folder / f"app-{time.strftime('%Y-%m-%d', time.localtime(stamp))}.jsonl"
    new_day = not path.exists()
    with path.open("a", encoding="utf-8") as f:
        f.write(json.dumps(event, ensure_ascii=False) + "\n")
    if new_day:
        prune(folder, stamp)
    traces.emit_event(kind, conv_id, event["data"], stamp)
    return event


def prune(folder: Path, now: float) -> None:
    for old in folder.glob("app-*.jsonl"):
        if now - old.stat().st_mtime > KEEP_DAYS * 86400:
            old.unlink(missing_ok=True)


def tail(folder: Path, count: int = 100, kind: str | None = None, conv_id: str | None = None) -> list[dict]:
    """The newest events, oldest first."""
    events: list[dict] = []
    for path in sorted(folder.glob("app-*.jsonl"), reverse=True):
        for line in reversed(path.read_text(encoding="utf-8").splitlines()):
            try:
                event = json.loads(line)
            except json.JSONDecodeError:
                continue
            if (kind is None or event.get("kind", "").startswith(kind)) and (conv_id is None or event.get("conv") == conv_id):
                events.append(event)
                if len(events) >= count:
                    return list(reversed(events))
    return list(reversed(events))


def tail_text(path: Path, lines: int, max_bytes: int = 2_000_000) -> list[str]:
    """The last `lines` lines of a text file (reads at most the last 2 MB). No file: no lines."""
    try:
        with open(path, "rb") as handle:
            handle.seek(0, 2)
            size = handle.tell()
            handle.seek(max(0, size - max_bytes))
            data = handle.read()
    except OSError:
        return []
    text = data.decode("utf-8", errors="replace")
    return [line[:2000] for line in text.splitlines()[-lines:]]
