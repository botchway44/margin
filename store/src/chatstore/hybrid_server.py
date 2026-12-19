"""The embedding server process (C-445 S2): `llama-server --embedding -ngl 0` on loopback, started on demand through OnDemandServer and stopped after 600 s idle.

CPU only (`-ngl 0`), a free port chosen by the OS (never 8123, 8124, 6026, 8888), registered with LocalAccess by the caller through `on_port`.
Nothing here runs unless `build_embedder` is called, and it is called only when hybrid search is enabled.
"""

from __future__ import annotations

import hashlib
import threading
import time
from collections.abc import Callable, Iterator
from contextlib import AbstractContextManager, ExitStack, contextmanager
from pathlib import Path
from urllib.parse import urlsplit

from .hybrid_config import EmbeddingConfig
from .hybrid_embedder import (
    EmbeddingUnavailable,
    LivePortRefused,
    LlamaEmbedder,
    refuse_live_port,
)
from .ondemand import OnDemandServer
from .summarize import SummaryUnavailable

EMBEDDING_ARGS = ("--embedding", "-ngl", "0", "-t", "4", "-c", "8192", "-b", "4096", "-ub", "4096", "--host", "127.0.0.1", "--no-webui")
START_TIMEOUT = 30.0
BACKOFF = 30.0  # seconds without a new start attempt after a start failed


def file_sha256(path: Path) -> str:
    digest = hashlib.sha256()
    with path.open("rb") as handle:
        for block in iter(lambda: handle.read(1 << 20), b""):
            digest.update(block)
    return digest.hexdigest()


class FixedServer:
    """An embedding server that is already running (tests, the benchmark): `--embedding-url`."""

    def __init__(self, url: str) -> None:
        port = urlsplit(url).port
        if port is None or urlsplit(url).hostname not in ("127.0.0.1", "localhost"):
            raise EmbeddingUnavailable(f"the embedding url must be a loopback address with a port: {url}")
        try:
            refuse_live_port(port)
        except LivePortRefused as error:
            raise EmbeddingUnavailable(str(error)) from error
        self.url = url.rstrip("/")

    def check(self) -> None:
        return None

    @property
    def ready(self) -> bool:
        return True

    def warm(self) -> None:
        return None

    @contextmanager
    def _use(self) -> Iterator[str]:
        yield self.url

    def use(self, start: bool = True) -> AbstractContextManager[str]:
        return self._use()

    def close(self) -> None:
        return None


class ManagedServer:
    """llama-server started on first use. `check` proves the model file is there and is the file the config names (sha256, once per file state).

    `ready` means the process has finished loading (health answered once), not merely that it was launched. Only `warm` and `use()` (the document path) start it;
    `use(start=False)` (the query path) never does and never waits behind a start."""

    def __init__(self, config: EmbeddingConfig, on_port: Callable[[int], None] | None = None, clock: Callable[[], float] = time.monotonic) -> None:
        self.config = config
        self.clock = clock
        self._retry_at = 0.0
        self._verified: tuple[int, int, int, int] | None = None
        self._warming = False
        self._up = False
        self._failure = ""
        self._lock = threading.Lock()

        def accept(port: int) -> None:
            refuse_live_port(port)
            if on_port is not None:
                on_port(port)

        self.server = OnDemandServer(
            config.llama_server, str(config.model_path or ""), config.idle_seconds, START_TIMEOUT,
            log_path=config.log_path, pid_path=config.pid_path, extra_args=EMBEDDING_ARGS, label="embedding model", on_port=accept,
        )

    def check(self) -> None:
        path = self.config.model_path
        if path is None or not path.is_file():
            raise EmbeddingUnavailable("the embedding model file is missing")
        try:
            stat = path.stat()
        except OSError as error:
            raise EmbeddingUnavailable("the embedding model file cannot be read") from error
        state = (stat.st_size, stat.st_mtime_ns, stat.st_ino, stat.st_ctime_ns)  # a file replaced in place (same size and time) is still seen
        if self._verified != state:
            try:
                changed = bool(self.config.model_sha256) and file_sha256(path) != self.config.model_sha256
            except OSError as error:
                raise EmbeddingUnavailable("the embedding model file cannot be read") from error
            if changed:
                raise EmbeddingUnavailable("the embedding model file does not match its checksum")
            self._verified = state
        with self._lock:
            if self._failure and self.clock() >= self._retry_at:
                self._failure = ""  # the back-off is over: the next query may start it again
            failure = self._failure
        if failure:
            raise EmbeddingUnavailable(failure)  # reported on every check during the back-off, not once

    @property
    def ready(self) -> bool:
        if not self.server.running:
            self._up = False  # stopped (idle) or died: it must be started again
        return self._up

    def warm(self) -> None:
        with self._lock:
            if self._warming or self.ready or (self._failure and self.clock() < self._retry_at):
                return
            self._warming = True
        threading.Thread(target=self._warm, daemon=True).start()

    def _warm(self) -> None:
        try:
            with self.server.use():  # holds the server's lock for the whole load; nothing on the query path takes it for long
                pass
            self._up = True
        except (SummaryUnavailable, ValueError, OSError) as error:  # ValueError: a refused live port
            with self._lock:
                self._failure = f"the embedding server could not start: {error}"
                self._retry_at = self.clock() + BACKOFF
        finally:
            with self._lock:
                self._warming = False

    def use(self, start: bool = True) -> AbstractContextManager[str]:
        return self._use(start)

    @contextmanager
    def _use(self, start: bool) -> Iterator[str]:
        with ExitStack() as stack:
            try:
                url = stack.enter_context(self.server.use(start=start))
            except (SummaryUnavailable, ValueError, OSError) as error:
                raise EmbeddingUnavailable(f"the embedding server could not start: {error}") from error
            if start:
                self._up = True  # a document batch that started it counts too
            yield url

    def close(self) -> None:
        self.server.close()


def build_embedder(enabled: bool, config: EmbeddingConfig, on_port: Callable[[int], None] | None = None) -> LlamaEmbedder | None:
    """None when the feature is off: no OnDemandServer is made, so no orphan sweep, no pid file and no process."""
    if not enabled:
        return None
    wait = min(config.start_wait, START_TIMEOUT)
    if config.url:
        return LlamaEmbedder(FixedServer(config.url), start_wait=wait)
    return LlamaEmbedder(ManagedServer(config, on_port), start_wait=wait)
