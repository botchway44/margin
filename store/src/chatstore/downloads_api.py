"""One model download at a time, in a background thread (docs/plans/zero-setup-first-run.md section 3, C-90).

DownloadManager runs the pinned catalog's files through downloads.fetch and reports a JSON-ready status the first-run page and
Settings poll. States: idle, downloading, paused, checking, done, failed, cancelled. Pause keeps the .part file; cancel can delete it.
The fetch function and the clock are injected so tests need no network and no sleeping.
"""

from __future__ import annotations

import shutil
import threading
import time
from collections.abc import Callable
from pathlib import Path
from typing import Protocol

from . import downloads, model_catalog
from .downloads import DownloadError, LowDisk, Paused

STATES = ("idle", "downloading", "paused", "checking", "done", "failed", "cancelled")
ACTIVE = ("downloading", "paused", "checking")
_WORDS = {
    "idle": "",
    "downloading": "Downloading the model.",
    "paused": "Paused. What is already downloaded is kept.",
    "checking": "Checking the file.",
    "done": "The model is ready.",
    "cancelled": "Cancelled.",
}


class FetchFn(Protocol):
    """The shape of downloads.fetch (so a test can pass a fake)."""

    def __call__(
        self,
        url: str,
        dest: Path,
        expected_bytes: int,
        expected_sha256: str,
        progress: Callable[[int, int], None] | None = None,
        stop: threading.Event | None = None,
        free_bytes: Callable[[], int] | None = None,
    ) -> Path: ...


class DownloadBusy(Exception):
    """A download is already running or paused; the message is plain words."""


class DownloadManager:
    """Runs one catalog download at a time and reports its state."""

    def __init__(self, models_dir: Path, fetch: FetchFn = downloads.fetch, clock: Callable[[], float] = time.monotonic) -> None:
        self.models_dir = models_dir
        self._fetch = fetch
        self._clock = clock
        self._lock = threading.Lock()
        self._thread: threading.Thread | None = None
        self._stop = threading.Event()
        self._state = "idle"
        self._id = ""
        self._done = 0
        self._total = 0
        self._base = 0
        self._began = 0.0
        self._message = ""

    def _entry(self, model_id: str) -> model_catalog.CatalogEntry:
        found = model_catalog.entry(model_id)
        if found is None:
            raise ValueError("That model is not one of the choices.")
        if len(found.files) != 1 or found.role != "chat":
            # Step 2 of docs/plans/zero-setup-first-run.md adds shards and the summary folder; until then a model that needs them is refused, never half-saved.
            raise ValueError("That model comes in several files or is not a chat model, so it cannot be downloaded this way yet.")
        return found

    def _part(self, found: model_catalog.CatalogEntry) -> Path:
        return self.models_dir / (found.file + ".part")

    def start(self, model_id: str) -> None:
        """Begin downloading a catalog model (an earlier .part is continued). Raises ValueError for an unknown id, DownloadBusy if one is active."""
        found = self._entry(model_id)
        with self._lock:
            if self._state in ACTIVE:
                raise DownloadBusy("A download is already in progress. Pause or cancel it first.")
            self._launch(found)

    def _launch(self, found: model_catalog.CatalogEntry) -> None:
        """Start the worker thread. Caller holds the lock and has checked nothing is active."""
        part = self._part(found)
        self._id, self._total = found.id, found.bytes
        self._done = part.stat().st_size if part.exists() else 0
        self._base, self._began, self._message = self._done, self._clock(), ""
        self._state = "downloading"
        self._stop = threading.Event()
        stop = self._stop
        self._thread = threading.Thread(target=self._run, args=(found, stop), daemon=True)
        self._thread.start()

    def _progress(self, stop: threading.Event, done: int, total: int) -> None:
        with self._lock:
            if stop is not self._stop or stop.is_set():
                return
            self._done, self._total = done, total
            if done >= total:
                self._state = "checking"

    def _run(self, found: model_catalog.CatalogEntry, stop: threading.Event) -> None:
        dest = self.models_dir / found.file
        self.models_dir.mkdir(parents=True, exist_ok=True)
        try:
            self._fetch(
                model_catalog.url(found), dest, found.bytes, found.sha256,
                progress=lambda done, total: self._progress(stop, done, total),
                stop=stop, free_bytes=lambda: shutil.disk_usage(self.models_dir).free,
            )
            outcome, words = "done", _WORDS["done"]
        except LowDisk as error:
            outcome, words = "paused", str(error)
        except Paused:
            return  # pause() or cancel() already set the state
        except DownloadError as error:
            outcome, words = "failed", str(error)
        except OSError:
            outcome, words = "failed", "The file could not be saved. Check that there is room on this computer."
        except Exception:  # a worker thread must never die silently with the page still showing "downloading"
            outcome, words = "failed", "Something went wrong with the download. Please try again."
        with self._lock:
            if stop is self._stop and not stop.is_set():
                self._state, self._message = outcome, words
                if outcome == "done":
                    self._done = self._total

    def pause(self) -> None:
        """Stop fetching and keep the .part file. Raises DownloadBusy when nothing is downloading."""
        with self._lock:
            if self._state not in ("downloading", "checking"):
                raise DownloadBusy("There is no download to pause.")
            self._stop.set()
            self._state, self._message = "paused", _WORDS["paused"]

    def resume(self) -> None:
        """Continue a paused download from the saved part. Raises DownloadBusy when nothing is paused."""
        with self._lock:
            if self._state != "paused":
                raise DownloadBusy("There is no paused download to continue.")
            old = self._thread
        if old is not None:
            old.join()
        with self._lock:
            if self._state != "paused":
                raise DownloadBusy("There is no paused download to continue.")
            self._launch(self._entry(self._id))

    def cancel(self, delete_part: bool) -> None:
        """Stop for good. With delete_part the saved .part file is removed too. Raises DownloadBusy when nothing is active."""
        with self._lock:
            if self._state not in ACTIVE:
                raise DownloadBusy("There is no download to cancel.")
            self._stop.set()
            self._state, self._message = "cancelled", _WORDS["cancelled"]
            old, model_id = self._thread, self._id
        if old is not None:
            old.join()
        if delete_part:
            self._part(self._entry(model_id)).unlink(missing_ok=True)
            with self._lock:
                self._done = 0

    def wait(self, timeout: float | None = None) -> None:
        """Block until the worker thread ends (for tests and shutdown)."""
        thread = self._thread
        if thread is not None:
            thread.join(timeout)

    def status(self) -> dict[str, object]:
        """The JSON-ready state the page polls."""
        with self._lock:
            elapsed = self._clock() - self._began
            speed = int((self._done - self._base) / elapsed) if self._state == "downloading" and elapsed > 0 else 0
            left = int((self._total - self._done) / speed) if speed > 0 else None
            found = model_catalog.entry(self._id)
            path = str(self.models_dir / found.file) if self._state == "done" and found is not None else None
            return {
                "state": self._state, "id": self._id, "doneBytes": self._done, "totalBytes": self._total,
                "bytesPerSecond": speed, "secondsLeft": left, "message": self._message or _WORDS.get(self._state, ""), "path": path,
            }
