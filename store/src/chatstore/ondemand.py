"""A model server that starts when it is needed and stops when it has been idle.

Why: the summary model (a few GB) only matters at the moment of a compaction. Keeping it loaded
all day costs memory the main model needs; on a 48 GB Mac that pushed swap to 95%. Loading takes
about 10 seconds, which a compaction can afford.

It runs llama-server on a free port (chosen at start, so it never collides with another program),
shares one process between overlapping requests, and stops it `idle_seconds` after the last one.
"""

from __future__ import annotations

import contextlib
import socket
import subprocess
import threading
import time
import urllib.request
from collections.abc import Iterator
from pathlib import Path

from .summarize import SummaryUnavailable


def free_port() -> int:
    with socket.socket() as probe:
        probe.bind(("127.0.0.1", 0))
        return probe.getsockname()[1]


class OnDemandServer:
    def __init__(
        self,
        binary: str,
        model: str,
        idle_seconds: float = 120,
        start_timeout: float = 180,
        log_path: Path | None = None,
        # The small model's window. providers.py limits one summary request to 24,000 tokens, about 75% of it:
        # change both together.
        extra_args: tuple[str, ...] = ("-c", "32768", "-np", "1", "-ngl", "99", "-fa", "on", "--jinja"),
    ) -> None:
        self.binary, self.model = binary, model
        self.idle_seconds, self.start_timeout = idle_seconds, start_timeout
        self.log_path = log_path
        self.extra_args = extra_args
        self._lock = threading.Lock()
        self._process: subprocess.Popen[bytes] | None = None
        self._port = 0
        self._users = 0
        self._timer: threading.Timer | None = None
        self.starts = 0  # how many times it has been started (for tests and curiosity)

    @property
    def running(self) -> bool:
        return self._process is not None and self._process.poll() is None

    def _start(self) -> None:
        if not Path(self.model).exists():
            raise SummaryUnavailable(f"summary model not found: {self.model}")
        self._port = free_port()
        log = open(self.log_path, "ab") if self.log_path else subprocess.DEVNULL
        try:
            self._process = subprocess.Popen(
                [self.binary, "-m", self.model, *self.extra_args, "--port", str(self._port)],
                stdout=log,
                stderr=log,
            )
        except OSError as error:
            raise SummaryUnavailable(f"could not start the summary model: {error}") from error
        self.starts += 1
        deadline = time.monotonic() + self.start_timeout
        while time.monotonic() < deadline:
            if self._process.poll() is not None:
                self._process = None
                raise SummaryUnavailable("the summary model exited while loading (see its log)")
            try:
                with urllib.request.urlopen(f"http://127.0.0.1:{self._port}/health", timeout=2) as r:
                    if r.status == 200:
                        return
            except OSError:
                pass
            time.sleep(0.3)
        self._stop_process()
        raise SummaryUnavailable(f"the summary model did not load within {self.start_timeout:.0f} s")

    def _stop_process(self) -> None:
        process, self._process = self._process, None
        if process is None or process.poll() is not None:
            return
        process.terminate()
        try:
            process.wait(timeout=10)
        except subprocess.TimeoutExpired:
            process.kill()
            process.wait()

    def _idle_stop(self) -> None:
        with self._lock:
            if self._users == 0:
                self._stop_process()

    @contextlib.contextmanager
    def use(self) -> Iterator[str]:
        """Yields the server's URL, starting the model first if it is not running."""
        with self._lock:
            if self._timer:
                self._timer.cancel()
                self._timer = None
            if not self.running:
                self._start()
            self._users += 1
            url = f"http://127.0.0.1:{self._port}"
        try:
            yield url
        finally:
            with self._lock:
                self._users -= 1
                if self._users == 0:
                    self._timer = threading.Timer(self.idle_seconds, self._idle_stop)
                    self._timer.daemon = True
                    self._timer.start()

    def close(self) -> None:
        """Stop now (the store is shutting down)."""
        with self._lock:
            if self._timer:
                self._timer.cancel()
            self._stop_process()
