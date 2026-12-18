"""The meaning index's life cycle (C-445 S3): ONE background thread, started only while hybrid search is on, stopped when it is turned off or the store stops.

Off (`MARGIN_SEARCH=fts`, or no `Margin.hybridSearch` = "1" pref; the default): no thread, no model process (`make_embedder` is not even called), no vector written. The only cost is
one tiny queue row per message and page, written by the triggers that already write the word index.
On: at start the version stamp is checked (hybrid_stamp.py), the thread drains the queues (hybrid_worker.py), and a change of the settings (`refresh`, called by the prefs route)
starts or stops it. The private chat list is honoured here too: a chat added to `Margin.notebookPrivateChats` loses its vectors at once (messages AND pages, whether or not hybrid is
on), and one removed is queued again.
"""

from __future__ import annotations

import json
import sys
import threading
from collections.abc import Callable, Mapping
from typing import Protocol

from .db import Store
from .fts_files import FileIndex
from .hybrid_config import PREF_KEY, search_enabled
from .hybrid_embedder import Embedder
from .hybrid_sources import MessageSource, PageSource, Source
from .hybrid_stamp import IndexStamp
from .hybrid_vectors import MESSAGES, PAGES, VectorIndex
from .hybrid_worker import IndexWorker

PRIVATE_PREF = "Margin.notebookPrivateChats"  # the same key as notebook.PRIVATE_PREF (not imported: notebook.py imports this package's neighbours)
POLL = 5.0  # seconds between two looks at an empty queue
JOIN_WAIT = 10.0


class IndexEmbedder(Embedder, Protocol):
    """What the life cycle needs of an embedder beyond `embed`: stop the model process and say how it is (`LlamaEmbedder` has both)."""

    def close(self) -> None: ...
    def state(self) -> str: ...


def stderr_log(line: str) -> None:
    print(line, file=sys.stderr)


class HybridIndexer:
    def __init__(
        self,
        store: Store,
        pages: FileIndex | None,
        prefs: Callable[[], tuple[Mapping[str, str], str]],
        make_embedder: Callable[[], IndexEmbedder | None],
        stamp: IndexStamp,
        idle: Callable[[], bool] | None = None,
        env: Mapping[str, str] | None = None,
        log: Callable[[str], None] = stderr_log,
        poll: float = POLL,
    ) -> None:
        self.prefs, self.make_embedder, self.stamp, self.idle, self.env, self.log, self.poll = prefs, make_embedder, stamp, idle, env, log, poll
        conn, lock = store.vectors_access()
        self.messages = MessageSource(conn, lock, VectorIndex(conn, lock, MESSAGES), self.is_private)
        self.sources: list[Source] = [self.messages]
        if pages is not None:
            page_conn, page_lock = pages.connection()
            self.pages: PageSource | None = PageSource(page_conn, page_lock, VectorIndex(page_conn, page_lock, PAGES), self.is_private)
            self.sources.append(self.pages)
        else:
            self.pages = None
        self._ctl = threading.Lock()
        self._plock = threading.Lock()  # the private list: one reader-and-writer at a time (_sync_private)
        self._thread: threading.Thread | None = None
        self._stop = threading.Event()
        self._embedder: IndexEmbedder | None = None
        self._private: frozenset[str] = frozenset()
        self._known = False  # becomes True once the private list was read from a settings file that was not damaged
        self._said = False
        self._status = "ok"
        self._sync_private(first=True)  # a chat that is already on the list never keeps a vector, even from before this start

    # --- the private list -------------------------------------------------------------------------

    def is_private(self, conv: str) -> bool:
        return conv in self._private

    def _listed(self) -> frozenset[str] | None:
        """The private list now. `prefs` is `Prefs.snapshot` (the settings and how the file was, from ONE read). A damaged file reads as no settings at all, so while its status
        is `corrupt` only ADDITIONS are taken and nothing is taken off the list: a damaged file must never make a private chat embeddable."""
        try:
            data, status = self.prefs()
            listed = json.loads(data.get(PRIVATE_PREF, "[]"))
        except (ValueError, AttributeError, OSError):
            return None  # unreadable: the list we had stays
        if not isinstance(listed, list):
            return None
        now = frozenset(c for c in listed if isinstance(c, str))
        self._status = status
        return self._private | now if status == "corrupt" else now

    def _sync_private(self, first: bool = False) -> None:
        with self._plock:  # read, assign and purge/requeue are ONE step: the worker's pass and the settings route must not interleave, or an older read could overwrite a newer list
            now = self._listed()
            if now is None:
                return
            added, removed = now - self._private, self._private - now
            if self._status != "corrupt":
                self._known = True
            self._private = now  # set BEFORE the deletes: a write that is just about to commit sees the new list in its guard
            for conv in added:
                for source in self.sources:
                    source.purge_conv(conv)
            if not first:
                for conv in removed:
                    for source in self.sources:
                        source.requeue_conv(conv)

    def _holding(self) -> bool:
        """The settings file was damaged when the store started, so which chats are private is UNKNOWN, not empty: embed nothing (the queues stay) until a readable file says."""
        if self._known:
            return False
        if not self._said:
            self._said = True
            self.log("chatstore: meaning index waiting: the private chat list is unknown because the settings file is damaged; nothing is embedded until it is readable")
        return True

    # --- life cycle ----------------------------------------------------------------------------------

    def enabled(self) -> bool:
        return search_enabled(self.prefs()[0].get(PREF_KEY), self.env)

    def refresh(self) -> None:
        """Called after any setting changed: update the private list, then start or stop the worker to match the setting."""
        with self._ctl:
            self._sync_private()
            if self.enabled():
                self._start()
            else:
                self._halt()

    def start(self) -> None:
        self.refresh()

    def _start(self) -> None:
        if self._thread is not None and self._thread.is_alive():
            return
        embedder = self.make_embedder()
        if embedder is None:
            return
        for source in self.sources:
            source.apply_stamp(self.stamp)
        self._embedder, self._stop = embedder, threading.Event()
        stop = self._stop
        worker = IndexWorker(self.sources, embedder, self.is_private, self.idle, self.log, stopping=stop.is_set, hold=self._holding)
        self._thread = threading.Thread(target=self._run, args=(worker, stop), name="meaning-index", daemon=True)
        self._thread.start()

    def _run(self, worker: IndexWorker, stop: threading.Event) -> None:
        while not stop.is_set():
            self._sync_private()
            if not worker.step():
                stop.wait(self.poll)

    def _halt(self) -> None:
        thread, embedder = self._thread, self._embedder
        self._stop.set()
        if embedder is not None:
            embedder.close()  # stops the model process: a request in flight fails at once and the thread leaves
        if thread is not None:
            thread.join(JOIN_WAIT)
        if thread is None or not thread.is_alive():
            self._thread = None  # a worker that is still inside a request keeps its place: `_start` will not run a second one beside it
        self._embedder = None

    def close(self) -> None:
        """The store is stopping: the thread is joined and the embedding model process is stopped."""
        with self._ctl:
            self._halt()

    # --- forget and status ---------------------------------------------------------------------------

    def forget_conv(self, conv: str) -> None:
        """A chat was deleted: its message vectors and queue rows go (the page vectors go with `FileIndex.forget`)."""
        self.messages.purge_conv(conv)

    def status(self) -> dict[str, object]:
        """Counts and words only, never any text."""
        queued_m, embedded_m = self.messages.counts()
        queued_p, embedded_p = self.pages.counts() if self.pages is not None else (0, 0)
        embedder = self._embedder
        return {
            "mode": "on" if self.enabled() else "off",
            "model": embedder.state() if embedder is not None else "missing",
            "queued_messages": queued_m, "queued_pages": queued_p, "embedded_messages": embedded_m, "embedded_pages": embedded_p,
        }


def hybrid_status(indexer: HybridIndexer | None) -> dict[str, object]:
    """The body of GET /api/search/hybrid/status. No indexer (not built here): off, nothing queued or embedded."""
    if indexer is None:
        return {"mode": "off", "model": "missing", "queued_messages": 0, "queued_pages": 0, "embedded_messages": 0, "embedded_pages": 0}
    return indexer.status()
