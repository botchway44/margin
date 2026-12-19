"""One hybrid search: the word search's list fused with the meaning list (C-445). The two routes call `hybrid_search` through hybrid_routes.py (slice S4); this module wires nothing itself.

`None` means "answer with the word search alone": the feature is off, the model is unavailable, or a query was slow. A search never fails because of the dense side.
"""

from __future__ import annotations

import re
import sys
import time
from collections.abc import Callable, Sequence
from dataclasses import dataclass

from .hybrid_embedder import Embedder, EmbeddingUnavailable
from .hybrid_fuse import FUSE_DEPTH, fuse
from .hybrid_vectors import Key, Restrict, VectorIndex

LOG_EVERY = 60.0  # seconds between two identical log lines


class OnceLog:
    """One line per reason per minute, so a model that is down does not fill the log."""

    def __init__(self, sink: Callable[[str], None] | None = None, clock: Callable[[], float] = time.monotonic, every: float = LOG_EVERY) -> None:
        self.sink = sink or (lambda line: print(line, file=sys.stderr))
        self.clock, self.every = clock, every
        self._last: dict[str, float] = {}

    def off_for_this_query(self, reason: str) -> None:
        key = re.sub(r"\d+(\.\d+)?", "N", reason)
        now = self.clock()
        if key in self._last and now - self._last[key] < self.every:
            return
        self._last[key] = now
        self.sink(f"chatstore: hybrid search off for this query ({reason}); words only")


@dataclass(frozen=True)
class Scope:
    convs: Sequence[str] | None = None  # None: everything the index holds
    since: float | None = None
    until: float | None = None
    restrict: Restrict | None = None


def hybrid_search(
    fts: list[str],
    query: str,
    embedder: Embedder | None,
    index: VectorIndex,
    scope: Scope,
    tie: Callable[[list[str], list[str]], list[str]],
    key_of: Callable[[Key], str | None],
    log: OnceLog,
) -> list[tuple[str, float]] | None:
    """(key, fused score) best first, or None to keep the word search's own reply. `fts` are the word search's keys in its order; `key_of` names a dense hit the same way (None skips it)."""
    if embedder is None:
        return None
    try:
        asked = embedder.embed_query(query)
        hits = index.search(asked, scope.convs, scope.since, scope.until, FUSE_DEPTH, scope.restrict)
        dense = [name for h in hits if (name := key_of(h.key)) is not None]  # None: a vector whose row is gone meanwhile
        return fuse(fts, dense, tie(fts, dense))
    except EmbeddingUnavailable as error:
        log.off_for_this_query(str(error))  # these messages are written by this package and never hold the person's words
    except Exception as error:  # noqa: BLE001  # a search must never fail because of the meaning side, whatever went wrong
        log.off_for_this_query(type(error).__name__)  # the class only: a KeyError's text can be the question itself
    return None
