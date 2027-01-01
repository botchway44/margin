"""Reading llama-server's /slots without keeping the model awake (--sleep-idle-seconds).

A /slots request restarts the server's idle timer, and wakes a sleeping model; /metrics and /props do neither. So /slots is read only while a request is running, or once
after one ran (the counters in /metrics moved). A server without /metrics (started without --metrics) is read as before.
"""

from __future__ import annotations

import json
import re
import urllib.error
import urllib.request
from collections.abc import Callable

TIMEOUT = 1.5
_METRIC = re.compile(r"^llamacpp:(\w+) (\S+)$", re.MULTILINE)
_COUNTERS = ("prompt_tokens_total", "tokens_predicted_total", "n_decode_total")


def _get(url: str) -> str:
    with urllib.request.urlopen(url, timeout=TIMEOUT) as response:
        return response.read().decode("utf-8", "replace")


class SlotsReader:
    def __init__(self, url: str, get: Callable[[str], str] = _get) -> None:
        self.url = url.rstrip("/")
        self.get = get
        self._seen: tuple[str, ...] | None = None
        self._slots: list[dict] = []

    def _metrics(self) -> dict[str, str] | None:
        """None when this server has no /metrics. OSError when it does not answer at all."""
        try:
            found = dict(_METRIC.findall(self.get(f"{self.url}/metrics")))
        except urllib.error.HTTPError:
            return None
        return found if "requests_processing" in found else None

    def fingerprint(self) -> tuple[str, ...] | None:
        """Changes when the model has done any work. None when that cannot be told."""
        try:
            metrics = self._metrics()
        except OSError:
            return None
        return None if metrics is None else tuple(metrics.get(name, "") for name in _COUNTERS)

    def _asleep(self) -> bool:
        try:
            return json.loads(self.get(f"{self.url}/props")).get("is_sleeping") is True
        except (OSError, ValueError, AttributeError):
            return False

    def fetch_slots(self) -> list[dict]:
        data = json.loads(self.get(f"{self.url}/slots"))
        return data if isinstance(data, list) else []

    def read(self) -> list[dict] | None:
        """The slots, or None while the model is asleep. OSError or ValueError when the server does not answer."""
        metrics = self._metrics()
        if metrics is None:
            return self.fetch_slots()
        busy = any(float(metrics.get(name, "0")) > 0 for name in ("requests_processing", "requests_deferred"))
        seen = tuple(metrics.get(name, "") for name in _COUNTERS)
        if not busy:
            if self._asleep():
                return None
            if seen == self._seen:
                return [{**slot, "is_processing": False} for slot in self._slots]
        self._slots = self.fetch_slots()
        self._seen = None if busy else seen  # read once more after the request ends, for its final numbers
        return self._slots
