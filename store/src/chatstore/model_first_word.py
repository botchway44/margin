"""The wait between a request leaving the chat page and the FIRST VISIBLE WORD of the answer (kept 30 days, numbers only).

llama-server's own timing line only covers reading the new prompt, which is a small part of what a person waits for (hidden thinking
and the first words come after it). Only the chat page sees the stream, so it times each request and reports the numbers here
(`POST /api/model/waits`): what kind of request it was, how many new prompt tokens, the milliseconds to the first thinking token (if the
model thought first), to the first visible word, and in all, and how many tokens were written. Never any text.

One row per request in `model-first-word.log`: "time,kind,new_tokens,reasoning_ms,first_word_ms,total_ms,written" (reasoning_ms is -1 when
the model did not think first). The main numbers count chat sends only; the other kinds are counted so the card can say so.
"""

from __future__ import annotations

import atexit
import math
import os
import threading
import time
from collections.abc import Callable
from pathlib import Path

from .model_activity import HISTORY_SECONDS, MAX_WINDOW, check_end
from .model_waits import COMPACT_EVERY, MAX_ROWS, paused, percentile

KINDS = ("send", "tool-step", "compaction", "continue", "other")  # what the chat page knows it asked for; anything else is refused
MAX_MS = 24 * 3600 * 1000.0
MAX_TOKENS = 10_000_000
MAX_POINTS = 400  # one point per chat send for the chart; a longer range is thinned evenly, always keeping the slowest

Row = tuple[float, str, int, float, float, float, int]  # time, kind, new tokens, ms to first thinking token (-1 none), ms to first word, total ms, tokens written


def _number(body: dict, key: str, limit: float, required: bool = True) -> float | str | None:
    """The value as a number in 0..limit, None when it is optional and absent, or the sentence to refuse it with."""
    value = body.get(key)
    if value is None and not required:
        return None
    if isinstance(value, bool) or not isinstance(value, (int, float)) or not math.isfinite(value) or value < 0 or value > limit:
        return f"{key} must be a number from 0 to {int(limit)}"
    return float(value)


class FirstWords:
    def __init__(self, clock: Callable[[], float] = time.time, path: Path | None = None) -> None:
        self.clock = clock
        self.path = path
        self.rows: list[Row] = []
        self.pending: list[Row] = []
        self.lock = threading.Lock()
        self.last_compact = clock()
        self._load()

    def _load(self) -> None:
        if self.path is None:
            return
        cutoff = self.clock() - HISTORY_SECONDS
        try:
            text = self.path.read_text(errors="replace")
        except OSError:
            return
        for line in text.split("\n"):
            parts = line.split(",")
            try:
                row = (float(parts[0]), parts[1], int(parts[2]), float(parts[3]), float(parts[4]), float(parts[5]), int(parts[6]))
            except (ValueError, IndexError):
                continue
            if len(parts) == 7 and row[1] in KINDS and math.isfinite(row[0]) and row[0] >= cutoff:
                self.rows.append(row)
        self.compact()

    def add(self, body: dict) -> str | None:
        """Record one request the chat page timed; None when taken, or the sentence saying what is wrong with it."""
        kind = body.get("kind")
        if kind not in KINDS:
            return f"kind must be one of {', '.join(KINDS)}"
        new = _number(body, "newTokens", MAX_TOKENS)
        first = _number(body, "firstWordMs", MAX_MS)
        total = _number(body, "totalMs", MAX_MS)
        written = _number(body, "written", MAX_TOKENS)
        reasoning = _number(body, "reasoningMs", MAX_MS, required=False)
        for value in (new, first, total, written, reasoning):
            if isinstance(value, str):
                return value
        assert isinstance(kind, str) and isinstance(new, float) and isinstance(first, float) and isinstance(total, float) and isinstance(written, float)
        row = (self.clock(), kind, int(new), -1.0 if reasoning is None else round(float(reasoning), 1), round(first, 1), round(total, 1), int(written))
        with self.lock:
            self.rows.append(row)
            self.pending.append(row)
            if len(self.rows) > MAX_ROWS:
                del self.rows[: len(self.rows) - MAX_ROWS]
        self.flush()
        if row[0] - self.last_compact > COMPACT_EVERY:
            self.compact()
        return None

    @staticmethod
    def _line(r: Row) -> str:
        return f"{r[0]},{r[1]},{r[2]},{r[3]},{r[4]},{r[5]},{r[6]}\n"

    def flush(self) -> None:
        if self.path is None or not self.pending:
            return
        batch = self.pending
        try:
            self.path.parent.mkdir(parents=True, exist_ok=True)
            with open(self.path, "a") as f:
                f.write("".join(self._line(r) for r in batch))
            self.pending = []
        except OSError:
            self.pending = batch[-1000:]

    def compact(self) -> None:
        """Drop rows older than 30 days, then rewrite the file (temp file, then an atomic rename)."""
        cutoff = self.clock() - HISTORY_SECONDS
        with self.lock:
            self.rows = [r for r in self.rows if r[0] >= cutoff][-MAX_ROWS:]
            rows = list(self.rows)
        self.last_compact = self.clock()
        if self.path is None:
            return
        tmp = self.path.with_name(self.path.name + ".tmp")
        try:
            self.path.parent.mkdir(parents=True, exist_ok=True)
            tmp.write_text("".join(self._line(r) for r in rows))
            os.replace(tmp, self.path)
            self.pending = []
        except OSError:
            pass

    def stats(self, window: float, end: float | None = None) -> dict:
        """Chat sends in the `window` seconds up to `end`: typical (median), slowest 10% (90th percentile), fastest and slowest first-word wait; paused ones are flagged and left out of the first three."""
        window = max(10.0, min(float(window), MAX_WINDOW))
        now = self.clock()
        stop = now if end is None else check_end(end, now)
        with self.lock:
            rows = [r for r in self.rows if stop - window <= r[0] <= stop]
        kinds: dict[str, int] = {}
        for r in rows:
            kinds[r[1]] = kinds.get(r[1], 0) + 1
        sends = [r for r in rows if r[1] == "send"]
        out: dict = {"count": len(sends), "kinds": kinds, "window": window, "typical": None, "slowest10": None, "fastest": None, "slowest": None, "paused": 0, "thinking": None, "points": []}
        if not sends:
            return out
        def asked(r: Row) -> tuple[float, int, float]:
            return (r[0], r[2], r[4])  # time, new tokens, wait: the shape the pause rule reads
        usable = [r for r in sends if not paused(asked(r))] or sends
        waits = [r[4] for r in usable]
        worst = max(sends, key=lambda r: r[4])
        thought = [r[3] for r in sends if r[3] >= 0]
        shown = sends if len(sends) <= MAX_POINTS else sorted({*sends[:: -(-len(sends) // MAX_POINTS)], worst}, key=lambda r: r[0])
        out.update(typical=percentile(waits, 0.5), slowest10=percentile(waits, 0.9), fastest=min(waits),
                   slowest={"ms": worst[4], "t": worst[0], "tokens": worst[2], "paused": paused(asked(worst))},
                   paused=len([r for r in sends if paused(asked(r))]),
                   thinking={"count": len(thought), "typical": percentile(thought, 0.5)} if thought else None,
                   points=[{"t": r[0], "ms": r[4], "totalMs": r[5], "written": r[6], "tokens": r[2], "paused": paused(asked(r))} for r in shown])
        return out

    def start(self) -> None:
        atexit.register(self.flush)
