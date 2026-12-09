"""What the chat model did over time: a sample every 2 seconds from llama-server's /slots, kept for 24 hours (and saved to disk, so a restart keeps it; time with no samples is a gap).

Each sample: how many tokens it wrote per second (decoded), how many prompt tokens it read per second (the
"reading the chat" phase before an answer), and how full its context was. The Home page's chart asks for a time
range and gets the samples averaged into at most `points` buckets, so a day fits on one chart.
"""

from __future__ import annotations

import atexit
import json
import os
import threading
import time
import urllib.request
from collections import deque
from collections.abc import Callable
from pathlib import Path

INTERVAL = 2.0
KEEP_SECONDS = 24 * 3600
FLUSH_EVERY = 15  # samples per disk write (30 s): one small append, never one per sample
COMPACT_EVERY = 3600.0  # seconds between rewrites that drop samples older than 24 h
GAP_AFTER = 10.0  # samples further apart than this mean nothing was recording (store off or model down)


def _get_slots(url: str) -> list[dict]:
    with urllib.request.urlopen(f"{url}/slots", timeout=1.5) as response:
        data = json.load(response)
    return data if isinstance(data, list) else []


class ModelActivity:
    def __init__(self, url: str, fetch: Callable[[str], list[dict]] = _get_slots, clock: Callable[[], float] = time.time, path: Path | None = None) -> None:
        self.url = url
        self.fetch = fetch
        self.clock = clock
        self.samples: deque[tuple[float, float, float, float]] = deque(maxlen=int(KEEP_SECONDS / INTERVAL) + 10)
        self.last: dict[int, tuple[int, int, int]] = {}  # slot -> (task, decoded, prompt processed)
        self.last_time = 0.0
        self.lock = threading.Lock()
        self.reachable = False
        self.path = path  # one line per sample: "time,wrote,read,context"; None keeps it in memory only
        self.pending: list[tuple[float, float, float, float]] = []
        self.last_compact = self.clock()
        self.load()

    def load(self) -> None:
        """Read the saved samples (last 24 h), skipping junk or a torn last line, then rewrite the file clean."""
        if self.path is None:
            return
        cutoff = self.clock() - KEEP_SECONDS
        try:
            text = self.path.read_text(errors="replace")
        except OSError:
            return
        for line in text.split("\n"):
            parts = line.split(",")
            try:
                row = (float(parts[0]), float(parts[1]), float(parts[2]), float(parts[3]))
            except (ValueError, IndexError):
                continue
            if row[0] >= cutoff and len(parts) == 4 and (not self.samples or row[0] > self.samples[-1][0]):
                self.samples.append(row)
        self.compact()

    def compact(self) -> None:
        """Rewrite the file with just the samples kept (temp file, then an atomic rename: a crash never loses the old one)."""
        if self.path is None:
            return
        cutoff = self.clock() - KEEP_SECONDS
        with self.lock:
            rows = [s for s in self.samples if s[0] >= cutoff]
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

    def series(self, window: float, points: int = 240) -> dict:
        """The last `window` seconds, averaged into at most `points` buckets (peak speeds are kept, not averaged away)."""
        window = max(10.0, min(float(window), KEEP_SECONDS))
        points = max(10, min(int(points), 1000))
        now = self.clock()
        with self.lock:
            recent = [s for s in self.samples if s[0] >= now - window]
        size = max(INTERVAL, window / points)
        buckets: dict[int, list[tuple[float, float, float, float]]] = {}
        for s in recent:
            buckets.setdefault(int((s[0] - (now - window)) // size), []).append(s)
        gaps = []
        for before, after in zip(recent, recent[1:]):
            if after[0] - before[0] > GAP_AFTER:
                gaps.append({"from": round(before[0], 1), "to": round(after[0], 1)})
        if recent and now - recent[-1][0] > GAP_AFTER:
            gaps.append({"from": round(recent[-1][0], 1), "to": round(now, 1)})
        out = []
        for _, group in sorted(buckets.items()):
            out.append({"t": round(group[-1][0], 1), "wrote": max(g[1] for g in group), "read": max(g[2] for g in group),
                        "context": round(sum(g[3] for g in group) / len(group), 3)})
        return {"points": out, "gaps": gaps, "reachable": self.reachable, "window": window}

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
