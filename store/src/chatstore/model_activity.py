"""What the chat model did over time: a sample every 2 seconds from llama-server's /slots (through model_slots.py, which lets an idle model sleep), kept for 30 days (and saved to disk, so a restart keeps it; time with no samples is a gap).

The last 24 hours are kept as the raw 2-second samples. Older samples are collapsed (at each compaction) into one row per
minute in the same "time,wrote,read,context" format (wrote and read are the minute's peak, context its mean), so 30 days stay
small. A minute with no samples has no row, so it still shows as a gap. `series(..., end=)` looks at any past window.

Each sample: how many tokens it wrote per second (decoded), how many prompt tokens it read per second (the
"reading the chat" phase before an answer), and how full its context was. The Home page's chart asks for a time
range and gets the samples averaged into at most `points` buckets, so a day fits on one chart.
"""

from __future__ import annotations

import atexit
import bisect
import json
import math
import os
import threading
import time
from collections import deque
from collections.abc import Callable
from pathlib import Path
from urllib.parse import parse_qs

from .model_slots import SlotsReader

INTERVAL = 2.0
KEEP_DAYS = 30
KEEP_SECONDS = 24 * 3600  # how long the raw 2-second samples are kept
MAX_WINDOW = (KEEP_DAYS + 1) * 24 * 3600  # the longest range one chart can show: all the stored days plus the day being recorded
HISTORY_SECONDS = KEEP_DAYS * 24 * 3600
MINUTE = 60.0
FLUSH_EVERY = 15  # samples per disk write (30 s): one small append, never one per sample
COMPACT_EVERY = 3600.0  # seconds between rewrites that collapse samples older than 24 h and drop rows older than 30 days
GAP_AFTER = 10.0  # samples further apart than this mean nothing was recording (store off or model down)


def check_end(end: float, now: float) -> float:
    """Where a window may end: a time in the future means now; older than the history kept is refused with a sentence the UI can show."""
    if not math.isfinite(end):
        raise ValueError("end must be a number of seconds")
    if end < now - HISTORY_SECONDS:
        raise ValueError(f"Only the last {KEEP_DAYS} days are kept.")
    return min(end, now)


Row = tuple[float, float, float, float]  # time, tokens written per second, prompt tokens read per second, context used 0..1


def collapse_minutes(rows: list[Row]) -> list[Row]:
    """One row per minute that has samples: wrote and read are the minute's peak, context its mean (a minute with none has no row)."""
    groups: dict[int, list[Row]] = {}
    for row in rows:
        groups.setdefault(int(row[0] // MINUTE), []).append(row)
    return [(minute * MINUTE, max(g[1] for g in group), max(g[2] for g in group), round(sum(g[3] for g in group) / len(group), 3)) for minute, group in sorted(groups.items())]


def _slots_of(url: str) -> Callable[[str], list[dict]]:
    reader = SlotsReader(url)
    return lambda _url: reader.read() or []  # asleep: nothing is running and no context is held


class ModelActivity:
    def __init__(self, url: str, fetch: Callable[[str], list[dict]] | None = None, clock: Callable[[], float] = time.time, path: Path | None = None) -> None:
        self.url = url
        self.fetch = fetch or _slots_of(url)
        self.clock = clock
        # raw samples: the last 24 h plus up to one compaction interval not yet collapsed (so none is lost between compactions)
        self.samples: deque[tuple[float, float, float, float]] = deque(maxlen=int((KEEP_SECONDS + 2 * COMPACT_EVERY) / INTERVAL) + 10)
        self.minutes: list[tuple[float, float, float, float]] = []  # one row per minute, oldest first, older than the raw day (same fields as a sample)
        self.last: dict[int, tuple[int, int, int]] = {}  # slot -> (task, decoded, prompt processed)
        self.last_time = 0.0
        self.lock = threading.Lock()
        self.reachable = False
        self.path = path  # one line per sample: "time,wrote,read,context"; None keeps it in memory only
        self.pending: list[tuple[float, float, float, float]] = []
        self.last_compact = self.clock()
        self.load()

    def load(self) -> None:
        """Read the saved rows (last 30 days), skipping junk or a torn last line, collapse the old ones, then rewrite the file clean."""
        if self.path is None:
            return
        cutoff = self.clock() - HISTORY_SECONDS
        try:
            text = self.path.read_text(errors="replace")
        except OSError:
            return
        loaded: list[Row] = []
        last = 0.0
        for line in text.split("\n"):
            parts = line.split(",")
            try:
                row = (float(parts[0]), float(parts[1]), float(parts[2]), float(parts[3]))
            except (ValueError, IndexError):
                continue
            if row[0] >= cutoff and len(parts) == 4 and row[0] > last:
                loaded.append(row)
                last = row[0]
        boundary = self._boundary()
        split = bisect.bisect_left(loaded, boundary, key=lambda r: r[0])
        self.minutes = collapse_minutes(loaded[:split])  # older than the raw day: never through the bounded deque of raw samples
        self.samples.extend(loaded[split:])
        self.compact()

    def _boundary(self) -> float:
        """The start of the raw day, on a whole minute: older samples are kept as minute rows only."""
        return math.floor((self.clock() - KEEP_SECONDS) / MINUTE) * MINUTE

    def _collapse(self) -> None:
        """Move raw samples older than the raw day into one row per minute (only whole minutes, so a minute is never split)."""
        boundary = self._boundary()
        old: list[Row] = []
        with self.lock:
            while self.samples and self.samples[0][0] < boundary:
                old.append(self.samples.popleft())
        self.minutes.extend(collapse_minutes(old))
        keep_from = bisect.bisect_left(self.minutes, self.clock() - HISTORY_SECONDS, key=lambda m: m[0])
        del self.minutes[:keep_from]

    def compact(self) -> None:
        """Collapse what is older than a day, then rewrite the file with every row kept (temp file, then an atomic rename: a crash never loses the old one)."""
        if self.path is None:
            return
        self._collapse()
        with self.lock:
            rows = [*self.minutes, *self.samples]
        tmp = self.path.with_name(self.path.name + ".tmp")
        try:
            self.path.parent.mkdir(parents=True, exist_ok=True)
            tmp.write_text("".join(f"{t},{w},{r},{c}\n" for t, w, r, c in rows))
            os.replace(tmp, self.path)
            self.pending = []
            self.last_compact = self.clock()
        except OSError:
            pass  # the chart still works from memory; it retries next time

    def flush(self) -> None:
        """Append the samples not yet on disk. A failure keeps them for the next try and never reaches the sampler."""
        if self.path is None or not self.pending:
            return
        batch = self.pending
        try:
            self.path.parent.mkdir(parents=True, exist_ok=True)
            with open(self.path, "a") as f:
                f.write("".join(f"{t},{w},{r},{c}\n" for t, w, r, c in batch))
            self.pending = []
        except OSError:
            self.pending = batch[-FLUSH_EVERY * 20:]  # bounded: a disk that stays broken cannot grow memory

    def sample(self) -> None:
        """Take one sample (the thread calls this every INTERVAL seconds)."""
        now = self.clock()
        try:
            slots = self.fetch(self.url)
            self.reachable = True
        except (OSError, ValueError):
            self.reachable = False
            return
        if self.last_time and now - self.last_time > GAP_AFTER:  # the counters are from before a pause: start over
            self.last = {}
            self.last_time = 0.0
        elapsed = max(0.2, now - self.last_time) if self.last_time else INTERVAL
        wrote = read = 0
        context = 0.0
        for i, slot in enumerate(slots):
            task = int(slot.get("id_task") or -1)
            decoded = int(((slot.get("next_token") or [{}])[0] or {}).get("n_decoded") or 0)
            processed = int(slot.get("n_prompt_tokens_processed") or 0)
            before = self.last.get(i)
            if before and slot.get("is_processing"):
                same = before[0] == task
                wrote += max(0, decoded - before[1]) if same else decoded
                read += max(0, processed - before[2]) if same else processed
            self.last[i] = (task, decoded, processed)
            if slot.get("n_ctx"):
                context = max(context, int(slot.get("n_prompt_tokens") or 0) / int(slot["n_ctx"]))
        self.last_time = now
        with self.lock:
            row = (now, round(wrote / elapsed, 1), round(read / elapsed, 1), round(context, 3))
            self.samples.append(row)
            self.pending.append(row)
        if len(self.pending) >= FLUSH_EVERY:
            self.flush()
        if now - self.last_compact > COMPACT_EVERY:
            self.compact()

    def _rows_between(self, start: float, end: float) -> list[tuple[float, float, tuple[float, float, float, float]]]:
        """(from, covered until, row) for every row in [start, end]: a raw sample covers an instant, a minute row the whole minute."""
        with self.lock:
            lo = bisect.bisect_left(self.minutes, start, key=lambda m: m[0])
            hi = bisect.bisect_right(self.minutes, end, key=lambda m: m[0])
            out = [(m[0], m[0] + MINUTE, m) for m in self.minutes[lo:hi]]
            out += [(s[0], s[0], s) for s in self.samples if start <= s[0] <= end]
        return out

    def series(self, window: float, points: int = 240, end: float | None = None) -> dict:
        """The `window` seconds up to `end` (default now), averaged into at most `points` buckets (peak speeds are kept, not averaged away).

        A past `end` also reports the time before the first row and after the last one as gaps (nothing was recording then); a live window does not.
        """
        window = max(10.0, min(float(window), MAX_WINDOW))
        points = max(10, min(int(points), 1000))
        now = self.clock()
        stop = now if end is None else check_end(end, now)
        past = stop < now - GAP_AFTER
        start = stop - window
        rows = self._rows_between(start, stop)
        size = max(INTERVAL, window / points)
        buckets: dict[int, list[tuple[float, float, float, float]]] = {}
        for first, _, s in rows:
            buckets.setdefault(int((first - start) // size), []).append(s)
        gaps = []
        for (_, before_end, _), (after, _, _) in zip(rows, rows[1:]):
            if after - before_end > GAP_AFTER:
                gaps.append({"from": round(before_end, 1), "to": round(after, 1)})
        if past and not rows:
            gaps = [{"from": start, "to": stop}]
        elif past:
            if rows[0][0] - start > GAP_AFTER:
                gaps.insert(0, {"from": start, "to": round(rows[0][0], 1)})
            if stop - rows[-1][1] > GAP_AFTER:
                gaps.append({"from": round(rows[-1][1], 1), "to": stop})
        elif rows and now - rows[-1][1] > GAP_AFTER:
            gaps.append({"from": round(rows[-1][1], 1), "to": round(now, 1)})
        out = []
        for _, group in sorted(buckets.items()):
            out.append({"t": round(group[-1][0], 1), "wrote": max(g[1] for g in group), "read": max(g[2] for g in group),
                        "context": round(sum(g[3] for g in group) / len(group), 3)})
        answer = {"points": out, "gaps": gaps, "reachable": self.reachable, "window": window}
        if past:
            answer["end"] = stop
        return answer

    def answer(self, query: str) -> tuple[int, dict]:
        """GET /api/model/activity?window=&points=&end=: the status and body (end is optional unix seconds; older than 30 days is refused)."""
        params = parse_qs(query)
        try:
            window = float(params.get("window", ["120"])[0])
            points = int(params.get("points", ["240"])[0])
            end = float(params["end"][0]) if "end" in params else None
        except ValueError:
            return 400, {"error": "window, points and end are numbers"}
        if not math.isfinite(window):
            return 400, {"error": "window, points and end are numbers"}
        try:
            return 200, self.series(window, points, end)
        except ValueError as error:
            return 400, {"error": str(error)}

    def start(self) -> None:
        def loop() -> None:
            while True:
                try:
                    self.sample()
                except Exception:  # noqa: BLE001  a bad answer must never stop the recording
                    pass
                time.sleep(INTERVAL)

        atexit.register(self.flush)
        threading.Thread(target=loop, daemon=True, name="model-activity").start()
