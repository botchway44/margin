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
        stamp: IndexStamp | Callable[[], IndexStamp],
        idle: Callable[[], bool] | None = None,
        env: Mapping[str, str] | None = None,
        log: Callable[[str], None] = stderr_log,
        poll: float = POLL,
        model_file: Callable[[], bool] | None = None,
        reason: Callable[[], str] | None = None,
    ) -> None:
        self.prefs, self.make_embedder, self.idle, self.env, self.log, self.poll = prefs, make_embedder, idle, env, log, poll
        self.stamp: Callable[[], IndexStamp] = (lambda: stamp) if isinstance(stamp, IndexStamp) else stamp  # a callable: the stamp of a model that was verified after the start (hybrid_args.py)
        self.reason = reason  # why a model file is refused, in a few words (status)
        self.model_file = model_file  # is the downloaded model file on disk now (the status route says so; the store reads it at start)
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
        self._pending = False  # switched on again while an old worker was still stopping
        self._private: frozenset[str] = frozenset()
        self._prev: frozenset[str] | None = None  # the list in the last READABLE snapshot that had the key; None after damage or when the key was missing
        self._known = False  # True once a list is known: kept from an earlier run, or read from a readable settings file
        self._said = False
        self._damaged = False
        self._status = "ok"
        self._saved: tuple[str, str] | None = None
        self._meta_conn, self._meta_lock = conn, lock
        self._load_private()
        self._sync_private()  # a chat that is already on the list never keeps a vector, even from before this start

    # --- the private list -------------------------------------------------------------------------
    #
    # The settings file can be damaged, replaced by a file with one key, or written by a page that never held the list. So the list is also kept HERE (chats.db, vec_meta key `private`):
    # a chat is ADDED whenever a readable file lists it, and TAKEN OFF only when it was in one readable snapshot and is missing from the next, and both snapshots held the key. After any damage,
    # or a file without the key, the next file may only add; a removal then needs the person to list the chat again and unlist it.

    def is_private(self, conv: str) -> bool:
        return conv in self._private

    def _meta(self, key: str) -> str | None:
        with self._meta_lock:
            row = self._meta_conn().execute("SELECT value FROM vec_meta WHERE key=?", (key,)).fetchone()
        return row[0] if row else None

    def _load_private(self) -> None:
        saved = self._meta("private")
        try:
            listed = json.loads(saved) if saved is not None else None
        except ValueError:
            listed = None
        if isinstance(listed, list):
            self._private = frozenset(c for c in listed if isinstance(c, str))
            self._known = True
            self._prev = self._private if self._meta("private_clean") == "1" else None
            self._saved = (json.dumps(sorted(self._private)), "1" if self._prev is not None else "0")
            for conv in self._private:  # old vectors of a chat kept private from an earlier run
                for source in self.sources:
                    source.purge_conv(conv)

    def _persist(self) -> None:
        value = (json.dumps(sorted(self._private)), "1" if self._prev is not None else "0")
        if value == self._saved:
            return
        with self._meta_lock, self._meta_conn() as db:
            db.execute("INSERT OR REPLACE INTO vec_meta(key, value) VALUES ('private', ?)", (value[0],))
            db.execute("INSERT OR REPLACE INTO vec_meta(key, value) VALUES ('private_clean', ?)", (value[1],))
        self._saved = value

    def _read(self) -> tuple[frozenset[str] | None, bool]:
        """(the list in the settings file or None, whether the file was readable). None with True: readable but the key is missing. None with False: damaged, or the key holds garbage."""
        try:
            data, status = self.prefs()
            if status == "corrupt":
                return None, False
            raw = data.get(PRIVATE_PREF)
            if raw is None:
                return None, True
            listed = json.loads(raw)
        except (ValueError, AttributeError, OSError):
            return None, False
        if not isinstance(listed, list):
            return None, False
        return frozenset(c for c in listed if isinstance(c, str)), True

    def _sync_private(self) -> None:
        with self._plock:  # read, assign and purge/requeue are ONE step: the worker's pass and the settings route must not interleave, or an older read could overwrite a newer list
            listed, readable = self._read()
            self._status = "ok" if readable else "corrupt"  # shown by the probe scripts and logs
            if listed is None:
                self._prev = None  # nothing after this may remove a chat until two snapshots with the key agree again
                if readable and not self._damaged:
                    self._known = True  # a fresh install, or an upgrade whose file never had the key: there is no list
                elif not readable and not self._known:
                    self._damaged = True  # no list was ever kept and the file is damaged: a later file WITHOUT the key proves nothing, only a file with the key does
                if self._known:
                    self._persist()
                return
            removed = (self._private - listed) & (self._prev or frozenset())
            now = (self._private | listed) - removed
            added = now - self._private
            self._known, self._prev = True, listed
            self._private = now  # set BEFORE the deletes: a write that is just about to commit sees the new list in its guard
            for conv in added:
                for source in self.sources:
                    source.purge_conv(conv)
            for conv in removed:
                for source in self.sources:
                    source.requeue_conv(conv)
            self._persist()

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

    def catch_up(self) -> None:
        """Fallback for a download that finished while no hook was wired: start the worker if it is not running. Only under the control lock and only after looking again (never waits on a halt),
        and it never marks a restart as pending."""
        if not self._ctl.acquire(blocking=False):
            return
        try:
            if self._thread is None and self.enabled():
                self._start()
        finally:
            self._ctl.release()

    def _start(self) -> None:
        if self._thread is not None and self._thread.is_alive():
            self._pending = True  # the old worker is still inside a request: it hands over to a new one when it ends
            return
        self._pending = False
        embedder = self.make_embedder()
        if embedder is None:
            return
        stamp = self.stamp()  # after make_embedder: it may have just verified a file that was downloaded after the start
        for source in self.sources:
            source.apply_stamp(stamp)
        self._embedder, self._stop = embedder, threading.Event()
        stop = self._stop
        worker = IndexWorker(self.sources, embedder, self.is_private, self.idle, self.log, stopping=stop.is_set, hold=self._holding)
        self._thread = threading.Thread(target=self._run, args=(worker, stop), name="meaning-index", daemon=True)
        self._thread.start()

    def _run(self, worker: IndexWorker, stop: threading.Event) -> None:
        try:
            while not stop.is_set():
                self._sync_private()
                if not worker.step():
                    stop.wait(self.poll)
        finally:
            self._hand_over()

    def _hand_over(self) -> None:
        """This worker is leaving. If hybrid search was switched on again while it was still finishing a request, start the one new worker now (never two: this one is on its last line).
        If the control lock is busy the next settings change does it (`refresh` calls `_start`)."""
        if not self._ctl.acquire(blocking=False):
            return
        try:
            if self._pending and self.enabled() and self._thread is threading.current_thread():
                self._thread = None
                self._start()
        finally:
            self._ctl.release()

    def _halt(self) -> None:
        self._pending = False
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

    def query_embedder(self) -> IndexEmbedder | None:
        """The embedder a search question uses: the one the worker runs with while hybrid search is on, None when it is off, was not started or has no model (the route answers words alone)."""
        return self._embedder

    # --- forget and status ---------------------------------------------------------------------------

    def forget_conv(self, conv: str) -> None:
        """A chat was deleted: its message vectors and queue rows go (the page vectors go with `FileIndex.forget`)."""
        self.messages.purge_conv(conv)

    def remove_index(self) -> bool:
        """"Remove the meaning index" (Settings): every vector, queue row and the stamp go; words, chats and the model file stay. False, and nothing is touched, while hybrid search is on
        (the worker would only make them again). Under the control lock, so a switch-on cannot start a worker half way through."""
        with self._ctl:
            if self.enabled():
                return False
            self._halt()
            for source in self.sources:
                source.clear()
            return True

    def status(self) -> dict[str, object]:
        """Counts and words only, never any text. When hybrid search is on, no worker runs and the model file is there now (a download that finished after the start), the worker is started
        here: the file is checked first (hybrid_args.py), so a person who switched the search on before the download sees it start without a restart."""
        if self._thread is None and self.enabled() and self.model_file is not None and self.model_file():
            self.catch_up()
        queued_m, embedded_m = self.messages.counts()
        queued_p, embedded_p = self.pages.counts() if self.pages is not None else (0, 0)
        embedder = self._embedder
        return {
            "mode": "on" if self.enabled() else "off",
            "model": embedder.state() if embedder is not None else "missing",
            "queued_messages": queued_m, "queued_pages": queued_p, "embedded_messages": embedded_m, "embedded_pages": embedded_p,
            "waiting": "private-list-unknown" if self.enabled() and not self._known else None,  # the worker is held: which chats are private is not known (damaged settings at start)
            "model_file": model_file_word(self.model_file),
            "reason": self.why(),
        }

    def why(self) -> str:
        """A few words for a model that cannot be used: the file is not the expected one, or (with the search on) it is not downloaded. Empty when a model runs or nothing is wrong."""
        if self._embedder is not None:
            return ""
        refused = self.reason() if self.reason is not None else ""
        if refused and (self.enabled() or self.prefs()[0].get(PREF_KEY) == "1"):  # a person who switched the search off is not told about a file
            return refused
        return NOT_DOWNLOADED if self.enabled() and model_file_word(self.model_file) == "missing" else ""


NOT_DOWNLOADED = "model not downloaded"


def model_file_word(check: Callable[[], bool] | None) -> str:
    return "present" if check is not None and check() else "missing"


def hybrid_status(indexer: HybridIndexer | None) -> dict[str, object]:
    """The body of GET /api/search/hybrid/status. No indexer (not built here): off, nothing queued or embedded."""
    if indexer is None:
        return {"mode": "off", "model": "missing", "queued_messages": 0, "queued_pages": 0, "embedded_messages": 0, "embedded_pages": 0, "waiting": None, "model_file": "missing", "reason": ""}
    return indexer.status()
