"""A model server that starts when it is needed and stops when it has been idle.

Why: the summary model (a few GB) only matters at the moment of a compaction. Keeping it loaded
all day costs memory the main model needs; on a 48 GB Mac that pushed swap to 95%. Loading takes
about 10 seconds, which a compaction can afford.

It runs llama-server on a free port (chosen at start, so it never collides with another program),
shares one process between overlapping requests, and stops it `idle_seconds` after the last one.
"""

from __future__ import annotations

import contextlib
import os
import signal
import socket
import subprocess
import threading
import time
import urllib.request
from collections.abc import Callable, Iterator, Mapping
from pathlib import Path

from .summarize import SummaryUnavailable


def free_port() -> int:
    with socket.socket() as probe:
        probe.bind(("127.0.0.1", 0))
        return probe.getsockname()[1]


def exit_on_signals() -> None:
    """Make `kill` (SIGTERM) and a closed Terminal (SIGHUP) end the program the normal way, so `finally`
    blocks run. Python's default is to die at once, which skipped the cleanup and left the summary model
    running with nobody to stop it (two of them sat in memory for hours)."""

    def leave(signum: int, frame: object) -> None:
        raise SystemExit(0)

    for name in ("SIGTERM", "SIGHUP"):
        if hasattr(signal, name):
            signal.signal(getattr(signal, name), leave)


def sweep_orphan(pid_path: Path, binary: str) -> int | None:
    """Stop a summary model that an earlier store left behind (it was killed without cleaning up).
    Only a process that is still named like the server and has no parent any more (its store is gone) is touched.
    Returns the pid that was stopped."""
    try:
        pid = int(pid_path.read_text().strip())
    except (OSError, ValueError):
        return None
    pid_path.unlink(missing_ok=True)
    try:
        info = subprocess.run(["ps", "-o", "ppid=,args=", "-p", str(pid)], capture_output=True, text=True, check=False).stdout.strip()
    except OSError:
        return None
    if not info:
        return None
    parent, _, args = info.partition(" ")
    if parent.strip() != "1" or os.path.basename(binary) not in args:
        return None
    for sig in (signal.SIGTERM, signal.SIGKILL):
        try:
            os.kill(pid, sig)
        except ProcessLookupError:
            break
        for _ in range(30):
            time.sleep(0.1)
            if subprocess.run(["ps", "-p", str(pid)], capture_output=True).returncode != 0:
                return pid
    return pid


# The health check goes to 127.0.0.1 and must never go through a proxy named in http_proxy (it would never come up, and a request could leave the Mac).
_LOCAL = urllib.request.build_opener(urllib.request.ProxyHandler({}))
NO_START_LOCK_WAIT = 0.05  # seconds a `use(start=False)` waits for the lock before it gives up
SUMMARY_GPU_LAYERS_ENV = "MARGIN_SUMMARY_GPU_LAYERS"


def summary_server_args(env: Mapping[str, str] | None = None) -> tuple[str, ...]:
    """llama-server arguments for the summary model: its window, one slot, and how many layers go on the GPU.

    Default 99 (all). Measured on the 4B summary model (docs/plans/gpu-offload.md, C-113): a 3.2k-token page summary takes
    14 s on the GPU and 150 s on the CPU (-ngl 0), far over the 30 s bar, so it stays on the GPU. `MARGIN_SUMMARY_GPU_LAYERS=0`
    moves it to the CPU for a machine whose GPU memory is short. A value that is not a whole number >= 0 is ignored.
    """
    raw = (os.environ if env is None else env).get(SUMMARY_GPU_LAYERS_ENV, "").strip()
    layers = raw if raw.isdigit() else "99"
    return ("-c", "32768", "-np", "1", "-ngl", layers, "-fa", "on", "--jinja")


class OnDemandServer:
    def __init__(
        self,
        binary: str,
        model: str,
        idle_seconds: float = 120,
        start_timeout: float = 180,
        log_path: Path | None = None,
        pid_path: Path | None = None,
        # The small model's window. providers.py limits one summary request to 24,000 tokens, about 75% of it:
        # change both together.
        extra_args: tuple[str, ...] | None = None,
        label: str = "summary model",  # what the log lines call this server
        on_port: Callable[[int], None] | None = None,  # told the port the model is about to listen on (Margin's own: refused to the shell and the browsers, local_access.py)
    ) -> None:
        self.binary, self.model = binary, model
        self.idle_seconds, self.start_timeout = idle_seconds, start_timeout
        self.log_path = log_path
        self.pid_path = pid_path
        self.on_port = on_port
        self.label = label
        if pid_path is not None:
            sweep_orphan(pid_path, binary)  # a model left behind by a store that was killed
        self.extra_args = summary_server_args() if extra_args is None else extra_args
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
            raise SummaryUnavailable(f"{self.label} not found: {self.model}")
        self._port = free_port()
        if self.on_port is not None:
            self.on_port(self._port)
        log = open(self.log_path, "ab") if self.log_path else subprocess.DEVNULL
        try:
            self._process = subprocess.Popen(
                [self.binary, "-m", self.model, *self.extra_args, "--port", str(self._port)],
                stdout=log,
                stderr=log,
            )
        except OSError as error:
            raise SummaryUnavailable(f"could not start the {self.label}: {error}") from error
        self.starts += 1
        if self.pid_path is not None:
            self.pid_path.parent.mkdir(parents=True, exist_ok=True)
            self.pid_path.write_text(str(self._process.pid))
        deadline = time.monotonic() + self.start_timeout
        while time.monotonic() < deadline:
            if self._process.poll() is not None:
                self._process = None
                raise SummaryUnavailable(f"the {self.label} exited while loading (see its log)")
            try:
                with _LOCAL.open(f"http://127.0.0.1:{self._port}/health", timeout=2) as r:
                    if r.status == 200:
                        return
            except OSError:
                pass
            time.sleep(0.3)
        self._stop_process()
        raise SummaryUnavailable(f"the {self.label} did not load within {self.start_timeout:.0f} s")

    def _stop_process(self) -> None:
        process, self._process = self._process, None
        if self.pid_path is not None:
            self.pid_path.unlink(missing_ok=True)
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
    def use(self, start: bool = True) -> Iterator[str]:
        """Yields the server's URL, starting the model first if it is not running.
        `start=False` (a search query that must never wait behind a load): it never starts the model, and raises SummaryUnavailable when it is not running
        or when another caller holds the lock for a start that is still loading."""
        if not self._lock.acquire(timeout=-1 if start else NO_START_LOCK_WAIT):
            raise SummaryUnavailable(f"the {self.label} is still starting")
        try:
            if self._timer:
                self._timer.cancel()
                self._timer = None
            if not self.running:
                if not start:
                    raise SummaryUnavailable(f"the {self.label} is not running")
                self._start()
            self._users += 1
            url = f"http://127.0.0.1:{self._port}"
        finally:
            self._lock.release()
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
