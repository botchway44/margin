"""What the chat model did over time: a sample every 2 seconds from llama-server's /slots, kept for 24 hours.

Each sample: how many tokens it wrote per second (decoded), how many prompt tokens it read per second (the
"reading the chat" phase before an answer), and how full its context was. The Home page's chart asks for a time
range and gets the samples averaged into at most `points` buckets, so a day fits on one chart.
"""

from __future__ import annotations

import json
import threading
import time
import urllib.request
from collections import deque
from collections.abc import Callable

INTERVAL = 2.0
KEEP_SECONDS = 24 * 3600


def _get_slots(url: str) -> list[dict]:
    with urllib.request.urlopen(f"{url}/slots", timeout=1.5) as response:
        data = json.load(response)
    return data if isinstance(data, list) else []


class ModelActivity:
    def __init__(self, url: str, fetch: Callable[[str], list[dict]] = _get_slots, clock: Callable[[], float] = time.time) -> None:
        self.url = url
        self.fetch = fetch
        self.clock = clock
        self.samples: deque[tuple[float, float, float, float]] = deque(maxlen=int(KEEP_SECONDS / INTERVAL) + 10)
        self.last: dict[int, tuple[int, int, int]] = {}  # slot -> (task, decoded, prompt processed)
        self.last_time = 0.0
        self.lock = threading.Lock()
        self.reachable = False

    def sample(self) -> None:
        """Take one sample (the thread calls this every INTERVAL seconds)."""
        now = self.clock()
        try:
            slots = self.fetch(self.url)
            self.reachable = True
        except (OSError, ValueError):
            self.reachable = False
            return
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
            self.samples.append((now, round(wrote / elapsed, 1), round(read / elapsed, 1), round(context, 3)))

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
        out = []
        for _, group in sorted(buckets.items()):
            out.append({"t": round(group[-1][0], 1), "wrote": max(g[1] for g in group), "read": max(g[2] for g in group),
                        "context": round(sum(g[3] for g in group) / len(group), 3)})
        return {"points": out, "reachable": self.reachable, "window": window}

    def start(self) -> None:
        def loop() -> None:
            while True:
                try:
                    self.sample()
                except Exception:  # noqa: BLE001  a bad answer must never stop the recording
                    pass
                time.sleep(INTERVAL)

        threading.Thread(target=loop, daemon=True, name="model-activity").start()
