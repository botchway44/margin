"""One pass of the meaning worker (C-445 S3): take queued rows, embed their pieces, write the vectors. No thread here (hybrid_indexer.py owns the thread), so every rule is testable with a fake embedder and a fake clock.

Order: NEW rows (queued by a trigger or a page write) in small batches, always; OLD rows (backfill: migration, a new stamp, a rebuilt chat) in batches of 64, only while the chat model is idle.
Never blocks a request: it takes the store's lock only for short reads and the one transaction that writes a row's vectors. The embedder's own bounded waits apply.
A model that is unavailable pauses the worker (1, 5, then 30 minutes) and leaves every queue intact. Log lines hold a reason written by this package, never a person's text.
"""

from __future__ import annotations

import sqlite3
import time
from collections.abc import Callable, Sequence

from .hybrid_embedder import Embedder, EmbeddingUnavailable
from .hybrid_sources import Source, Unit
from .hybrid_text import pieces, text_sha
from .hybrid_vectors import Key

NEW_BATCH = 8
OLD_BATCH = 64
PIECE_BATCH = 64  # pieces in one request to the embedding server
MAX_ATTEMPTS = 3  # a row that fails on its own this many times is dropped from the queue
BACKOFF = (60.0, 300.0, 1800.0)  # seconds after the 1st, 2nd and later failures in a row


class IndexWorker:
    def __init__(
        self,
        sources: Sequence[Source],
        embedder: Embedder,
        is_private: Callable[[str], bool],
        idle: Callable[[], bool] | None = None,
        log: Callable[[str], None] = lambda line: None,
        clock: Callable[[], float] = time.monotonic,
        stopping: Callable[[], bool] = lambda: False,
        hold: Callable[[], bool] = lambda: False,
    ) -> None:
        self.sources, self.embedder, self.is_private, self.idle, self.log, self.clock, self.stopping = sources, embedder, is_private, idle, log, clock, stopping
        self.hold = hold  # True: do nothing at all and leave every queue as it is (the private chat list is not known)
        self._failures = 0
        self._retry_at = 0.0
        self._healthy = False  # an embedding came back since the last pause

    @property
    def paused(self) -> bool:
        return self.clock() < self._retry_at

    def step(self) -> bool:
        """One batch. True when it did work (the caller comes straight back), False when there is nothing to do now (or it is paused)."""
        if self.paused or self.hold():
            return False
        try:
            for backfill in (False, True):
                if backfill and not (self.idle is not None and self.idle()):  # no idle check means no backfill: the chat model is never slowed by old rows
                    return False
                for source in self.sources:
                    keys = source.batch(OLD_BATCH if backfill else NEW_BATCH, backfill)
                    if keys:
                        self._run(source, keys)
                        self._failures = 0
                        return True
        except EmbeddingUnavailable as error:
            self._pause(str(error))  # written by this package; it never holds a person's words
        except Exception as error:  # noqa: BLE001  (a sqlite error or anything outside a row) a background thread must outlive any one failure; the class only, a message could hold text
            self._pause(type(error).__name__)
        return False

    def _run(self, source: Source, keys: Sequence[Key]) -> None:
        """Embed a batch. A failure that is not "the model is unavailable" is blamed on a row, not on the batch: the rows are retried ONE AT A TIME so the good ones go through.
        If EVERY row fails, the fault is the model's (or the batch's), so the worker pauses and no row is charged an attempt. Only a row that fails alone while its siblings succeed counts
        an attempt (a lone row counts too once this worker has embedded something since it last paused, so a poison row at the end of the queue still goes)."""
        try:
            self._embed(source, keys)
            return
        except (EmbeddingUnavailable, sqlite3.Error):
            raise  # the model or the database, not a row: the whole worker pauses
        except Exception as error:  # noqa: BLE001  any other failure belongs to some row
            first = error
        failed: list[tuple[Key, Exception]] = []
        for key in keys if len(keys) > 1 else ():
            try:
                self._embed(source, [key])
            except (EmbeddingUnavailable, sqlite3.Error):
                raise
            except Exception as alone:  # noqa: BLE001
                failed.append((key, alone))
        if len(keys) == 1:
            failed = [(keys[0], first)]
        if len(failed) == len(keys) and not (len(keys) == 1 and self._healthy):
            raise EmbeddingUnavailable(f"every row of a batch failed ({type(first).__name__})")  # pauses with back-off; no attempt is counted against any row
        for key, error in failed:
            self._blame(source, key, error)

    def _blame(self, source: Source, key: Key, error: Exception) -> None:
        if source.fail(key) >= MAX_ATTEMPTS:
            source.gone(key)
            self.log(f"chatstore: meaning index skipped one row after {MAX_ATTEMPTS} failed attempts ({type(error).__name__})")  # the class only, never the row's text

    def _pause(self, reason: str) -> None:
        wait = BACKOFF[min(self._failures, len(BACKOFF) - 1)]
        self._failures += 1
        self._healthy = False
        self._retry_at = self.clock() + wait
        self.log(f"chatstore: meaning index paused ({reason}); trying again in {int(wait // 60)} min")

    def _embed(self, source: Source, keys: Sequence[Key]) -> None:
        work: list[tuple[Unit, list[str], list[str]]] = []
        for key in keys:
            unit = source.read(key)
            if unit is None or self.is_private(unit.conv) or not (parts := pieces(unit.text)):
                source.gone(key)  # deleted, no longer indexed, on the private list or nothing to embed: never embedded, and off the queue
                continue
            shas = [text_sha(p) for p in parts]
            if source.vectors.shas(key) == shas:
                source.settle(unit)  # unchanged text: keep the vectors
                continue
            work.append((unit, parts, shas))
        flat = [p for _, parts, _ in work for p in parts]
        vectors: list[Sequence[float]] = []
        for start in range(0, len(flat), PIECE_BATCH):
            if self.stopping():
                return
            vectors.extend(self.embedder.embed(flat[start : start + PIECE_BATCH]))
        if flat:
            self._healthy = True
        if len(vectors) != len(flat):
            raise EmbeddingUnavailable("the embedder returned a different number of vectors")
        at = 0
        for unit, parts, shas in work:
            source.commit(unit, list(zip(shas, vectors[at : at + len(parts)])))  # False: the row changed or was deleted meanwhile; it stays queued (or is gone) and is read again
            at += len(parts)
