"""How long each request waited before the answer started, read from llama-server's own timing line (kept 30 days, numbers only).

llama-server writes one line per finished request: `slot print_timing: id 0 | task 12 | prompt eval time = 182.31 ms / 46 tokens (...)`.
That is the time spent reading the NEW prompt (what is already in its cache is not counted) and how many tokens that was. The line
carries only the server's uptime clock, so each line is stamped with the store's clock when it is read (at most 2 s late). The log's
old lines have no date and are not guessed: reading starts at the end of the file.

One row per request in `model-waits.log`: "time,new_tokens,wait_ms". Never any text: only two numbers are taken from a line, and
whether a request was a chat send or a background job is not in the log, so it is not recorded or claimed.
"""

from __future__ import annotations

import atexit
import math
import os
import re
import threading
import time
from collections.abc import Callable
from pathlib import Path
from typing import TYPE_CHECKING
from urllib.parse import parse_qs

from .model_activity import HISTORY_SECONDS, KEEP_DAYS, MAX_WINDOW, check_end

if TYPE_CHECKING:
    from .model_first_word import FirstWords

__all__ = ["KEEP_DAYS", "ModelWaits"]

COMPACT_EVERY = 3600.0
MAX_ROWS = 200_000
PAUSED_BELOW = 10.0  # a request that read under this many tokens a second, and waited over PAUSED_AFTER ms, was paused (the Mac slept or the model stopped mid-request), not slow
PAUSED_AFTER = 10_000.0
MIN_READING = 20  # a prompt shorter than this gives a noisy speed, so it is left out of the reading speed
LINE = re.compile(r"print_timing: .*?prompt eval time =\s*([0-9.]+) ms /\s*(\d+) tokens")
SIZES: list[tuple[str, str, int, float]] = [  # id, label, from (included), to (excluded)
    ("under-200", "Under 200 tokens", 0, 200),
    ("200-2k", "200 to 2,000", 200, 2000),
    ("2k-8k", "2,000 to 8,000", 2000, 8000),
    ("8k-20k", "8,000 to 20,000", 8000, 20000),
    ("over-20k", "Over 20,000", 20000, math.inf),
]

Row = tuple[float, int, float]  # time, new prompt tokens, wait in ms


def percentile(values: list[float], share: float) -> float:
    """The value `share` (0..1) of the way up the sorted values, interpolated between neighbours."""
    ordered = sorted(values)
    at = share * (len(ordered) - 1)
    low = int(at)
    high = min(low + 1, len(ordered) - 1)
    return round(ordered[low] + (ordered[high] - ordered[low]) * (at - low), 1)


def paused(row: Row) -> bool:
    """A wait far beyond what its size allows: over 10 s at under 10 tokens a second. Left out of typical and slowest 10%, still shown as the slowest, flagged."""
    return row[2] > PAUSED_AFTER and row[1] / (row[2] / 1000) < PAUSED_BELOW


def summary(rows: list[Row]) -> dict:
    """Typical (median) and slowest 10% (90th percentile) of the waits that are not paused (never the average), and the slowest request of all, flagged when paused."""
    usable = [r for r in rows if not paused(r)] or rows
    waits = [r[2] for r in usable]
    worst = max(rows, key=lambda r: r[2])
    return {"typical": percentile(waits, 0.5), "slowest10": percentile(waits, 0.9), "slowest": {"ms": worst[2], "t": worst[0], "tokens": worst[1], "paused": paused(worst)}, "paused": len(rows) - len([r for r in rows if not paused(r)])}


class ModelWaits:
    def __init__(self, log: Path, clock: Callable[[], float] = time.time, path: Path | None = None, first: FirstWords | None = None) -> None:
        self.first = first  # the chat page's own timing of each request (model_first_word.py)
        self.log = log  # llama-server's log, only read
        self.clock = clock
        self.path = path  # "time,new_tokens,wait_ms" per request; None keeps it in memory only
        self.rows: list[Row] = []
        self.pending: list[Row] = []
        self.lock = threading.Lock()
        self.offset = 0
        self.inode = 0
        self.rest = ""  # the unfinished last line from the previous read
        self.last_compact = clock()
        self._load()
        self._start_at_end()

    def _start_at_end(self) -> None:
        try:
            info = self.log.stat()
        except OSError:
            return
        self.offset, self.inode = info.st_size, info.st_ino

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
                row = (float(parts[0]), int(parts[1]), float(parts[2]))
            except (ValueError, IndexError):
                continue
            if len(parts) == 3 and math.isfinite(row[0]) and row[0] >= cutoff:
                self.rows.append(row)
        self.compact()

    def read_log(self) -> None:
        """Take the timing lines written since the last read (a shorter or replaced file means the server restarted: read it from the top)."""
        try:
            info = self.log.stat()
            if info.st_ino != self.inode or info.st_size < self.offset:
                self.offset, self.inode, self.rest = 0, info.st_ino, ""
            if info.st_size == self.offset:
                return
            with open(self.log, "rb") as f:
                f.seek(self.offset)
                data = f.read()
        except OSError:
            return
        self.offset += len(data)
        lines = (self.rest + data.decode(errors="replace")).split("\n")
        self.rest = lines.pop()  # the last piece has no end yet
        now = self.clock()
        for line in lines:
            found = LINE.search(line)
            if found:
                row = (now, int(found.group(2)), round(float(found.group(1)), 1))
                with self.lock:
                    self.rows.append(row)
                    self.pending.append(row)
        if len(self.rows) > MAX_ROWS:
            with self.lock:
                del self.rows[: len(self.rows) - MAX_ROWS]
        self.flush()
        if now - self.last_compact > COMPACT_EVERY:
            self.compact()

    def flush(self) -> None:
        """Append the rows not yet on disk. A failure keeps them (bounded) for the next try."""
        if self.path is None or not self.pending:
            return
        batch = self.pending
        try:
            self.path.parent.mkdir(parents=True, exist_ok=True)
            with open(self.path, "a") as f:
                f.write("".join(f"{t},{n},{ms}\n" for t, n, ms in batch))
            self.pending = []
        except OSError:
            self.pending = batch[-1000:]

    def compact(self) -> None:
        """Drop rows older than 30 days (or past the cap), then rewrite the file (temp file, then an atomic rename: a crash never loses the old one)."""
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
            tmp.write_text("".join(f"{t},{n},{ms}\n" for t, n, ms in rows))
            os.replace(tmp, self.path)
            self.pending = []
        except OSError:
            pass  # it works from memory and retries next time

    def stats(self, window: float, end: float | None = None) -> dict:
        """The numbers for the `window` seconds up to `end` (default now): wait before the answer, reading speed, and the wait by prompt size."""
        window = max(10.0, min(float(window), MAX_WINDOW))
        now = self.clock()
        stop = now if end is None else check_end(end, now)
        with self.lock:
            rows = [r for r in self.rows if stop - window <= r[0] <= stop]
        sizes = []
        for id_, label, low, high in SIZES:
            part = [r for r in rows if low <= r[1] < high]
            sizes.append({"id": id_, "label": label, "count": len(part), **(summary(part) if part else {})})
        speeds = [r[1] / (r[2] / 1000) for r in rows if r[1] >= MIN_READING and r[2] > 0 and not paused(r)]
        reading = {"fastest": round(max(speeds), 1), "typical": percentile(speeds, 0.5)} if speeds else None
        return {"count": len(rows), "reading": reading, "wait": summary(rows) if rows else None, "sizes": sizes, "window": window,
                "firstWord": self.first.stats(window, end) if self.first else None}

    def answer(self, query: str) -> tuple[int, dict]:
        """GET /api/model/waits?window=&end=: the status and body (the same window and end as /api/model/activity)."""
        params = parse_qs(query)
        try:
            window = float(params.get("window", ["600"])[0])
            end = float(params["end"][0]) if "end" in params else None
        except ValueError:
            return 400, {"error": "window and end are numbers"}
        if not math.isfinite(window):
            return 400, {"error": "window and end are numbers"}
        try:
            return 200, self.stats(window, end)
        except ValueError as error:
            return 400, {"error": str(error)}

    def start(self) -> None:
        def loop() -> None:
            while True:
                try:
                    self.read_log()
                except Exception:  # noqa: BLE001  a bad line must never stop the recording
                    pass
                time.sleep(2.0)

        atexit.register(self.flush)
        if self.first:
            self.first.start()
        threading.Thread(target=loop, daemon=True, name="model-waits").start()
