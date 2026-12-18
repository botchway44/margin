"""Turning text into vectors through a small local embedding server (C-445). Every failure is `EmbeddingUnavailable`; the caller answers with the word search alone."""

from __future__ import annotations

import http.client
import json
import math
import threading
import time
import urllib.error
import urllib.request
from array import array
from collections import OrderedDict
from collections.abc import Callable, Sequence
from contextlib import AbstractContextManager
from typing import Protocol

from .hybrid_config import DIMENSION, QUERY_BUDGET, START_WAIT
from .hybrid_text import QUERY_PREFIX
from .hybrid_vectors import normalise

DOC_TIMEOUT = 120.0
QUERY_CACHE = 256
POLL = 0.02
LIVE_PORTS = frozenset({8123, 8124, 6026, 8888})  # the app, the store, the trace viewer, SearXNG: the embedding server never uses them


class EmbeddingUnavailable(Exception):
    """No vector this time (model missing, server down or slow). Never shown to the person."""


class RowRejected(ValueError):
    """The server answered, but this one text came back unusable (not finite, too large, or the wrong size). The fault is the row's, not the model's: the worker retries rows alone."""


class LivePortRefused(ValueError):
    pass


def refuse_live_port(port: int) -> None:
    if port in LIVE_PORTS:
        raise LivePortRefused(f"the embedding server may not use port {port}")


class Embedder(Protocol):
    def embed(self, texts: list[str]) -> list[array[float]]:
        """Normalised vectors for documents (no prefix), one per text, in order."""
        ...

    def embed_query(self, text: str) -> array[float]:
        """A normalised vector for a question; fast or `EmbeddingUnavailable`."""
        ...


class EmbeddingServer(Protocol):
    def check(self) -> None:
        """Raise EmbeddingUnavailable when the server cannot run at all (model file missing or wrong)."""
        ...

    @property
    def ready(self) -> bool: ...

    def warm(self) -> None:
        """Start it in the background (single-flight: a second call while it loads does nothing)."""
        ...

    def use(self, start: bool = True) -> AbstractContextManager[str]:
        """The server's URL. `start=False` never starts it (the query path): it raises when it is not running."""
        ...

    def close(self) -> None:
        """Stop the child process now (the store is shutting down)."""
        ...


# Its own opener with NO proxy handler: urllib would otherwise send a query's text to whatever http_proxy names. Loopback only, never a proxy.
_OPENER = urllib.request.build_opener(urllib.request.ProxyHandler({}))

Post = Callable[[str, dict[str, object], float], object]


def post_json(url: str, body: dict[str, object], timeout: float) -> object:
    request = urllib.request.Request(url, data=json.dumps(body).encode(), headers={"Content-Type": "application/json"})
    try:
        with _OPENER.open(request, timeout=timeout) as response:
            data: object = json.loads(response.read())
    except (urllib.error.URLError, OSError, ValueError, http.client.HTTPException) as error:  # URLError covers HTTP errors; ValueError a reply that is not JSON; timeouts are OSError; HTTPException a short body
        raise EmbeddingUnavailable(f"embedding server: {error}") from error
    return data


def _vectors(reply: object, count: int) -> list[array[float]]:
    rows = reply.get("data") if isinstance(reply, dict) else None
    if not isinstance(rows, list) or len(rows) != count:
        raise EmbeddingUnavailable("the embeddings reply does not hold one row per text")
    out: dict[int, array[float]] = {}
    for row in rows:
        vector = row.get("embedding") if isinstance(row, dict) else None
        index = row.get("index") if isinstance(row, dict) else None
        if not isinstance(vector, list) or not isinstance(index, int) or isinstance(index, bool):
            raise EmbeddingUnavailable("an embeddings row has no index or vector")
        try:
            numbers = [float(x) for x in vector if isinstance(x, (int, float)) and not isinstance(x, bool)]
        except OverflowError as error:  # an integer too large for a float
            raise RowRejected("a vector holds a number that is too large") from error
        if not all(math.isfinite(x) for x in numbers):
            raise RowRejected("a vector holds a number that is not finite")
        if len(numbers) != DIMENSION:
            raise RowRejected(f"a vector has {len(numbers)} numbers, not {DIMENSION}")
        out[index] = normalise(numbers)
    if sorted(out) != list(range(count)):
        raise EmbeddingUnavailable("the embeddings rows are not numbered 0..n-1")
    return [out[i] for i in range(count)]


class LlamaEmbedder:
    def __init__(
        self,
        server: EmbeddingServer,
        post: Post = post_json,
        clock: Callable[[], float] = time.monotonic,
        query_budget: float = QUERY_BUDGET,
        sleep: Callable[[float], None] = time.sleep,
        start_wait: float = START_WAIT,
    ) -> None:
        self.server, self.post, self.clock, self.query_budget = server, post, clock, query_budget
        self.sleep, self.start_wait = sleep, start_wait
        self._queries: OrderedDict[str, array[float]] = OrderedDict()
        self._cache_lock = threading.Lock()  # the query cache is read and evicted from several request threads

    def close(self) -> None:
        self.server.close()

    def state(self) -> str:
        """For the status route, no side effect: `missing` (no usable model file), `ready` (answering now) or `starting` (a model that is stopped or loading)."""
        try:
            self.server.check()
        except EmbeddingUnavailable:
            return "missing"
        return "ready" if self.server.ready else "starting"

    def embed(self, texts: Sequence[str]) -> list[array[float]]:
        if not texts:
            return []
        self.server.check()
        with self.server.use() as url:
            return _vectors(self.post(f"{url}/v1/embeddings", {"input": list(texts)}, DOC_TIMEOUT), len(texts))

    def _wait_for_start(self) -> None:
        """Queue and wait for a cold start, bounded by `start_wait`. Concurrent queries share one start (`warm` is single-flight); a failed start ends the wait at once."""
        deadline = self.clock() + self.start_wait
        while not self.server.ready:
            self.server.warm()
            if self.clock() >= deadline:
                raise EmbeddingUnavailable("the embedding model is starting")
            self.sleep(POLL)
            self.server.check()  # a start that failed raises its own reason here

    def embed_query(self, text: str) -> array[float]:
        with self._cache_lock:
            if (cached := self._queries.get(text)) is not None:
                self._queries.move_to_end(text)
                return cached
        self.server.check()
        self._wait_for_start()
        with self.server.use(start=False) as url:
            started = self.clock()  # the 2 s budget is for the embedding only: not for the start, not for the lock
            vector = _vectors(self.post(f"{url}/v1/embeddings", {"input": [QUERY_PREFIX + text]}, self.query_budget), 1)[0]
        took = self.clock() - started
        if took > self.query_budget:
            raise EmbeddingUnavailable(f"the query took {took:.1f} s to embed (limit {self.query_budget:.0f} s)")
        with self._cache_lock:
            self._queries[text] = vector
            if len(self._queries) > QUERY_CACHE:
                self._queries.popitem(last=False)
        return vector
