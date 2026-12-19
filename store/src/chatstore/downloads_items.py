"""One item of the first-run download queue: the chat model or the summary helper, each a catalog entry of one or more files (downloads_api.py, C-90 step 2)."""

from __future__ import annotations

import threading
from dataclasses import dataclass, field
from pathlib import Path

from . import model_catalog

ROLES = ("chat", "summary", "embedding")  # the order they download in (the same order as firstrun_state.ENV_KEYS)
STATES = ("queued", "downloading", "paused", "checking", "done", "failed", "cancelled", "skipped")
RUNNING = ("downloading", "checking")
HOLDING = ("queued", "downloading", "paused", "checking")  # an item in one of these still owns the queue
TERMINAL = ("done", "failed", "cancelled", "skipped")
MARGIN = model_catalog.MARGIN  # room kept free on top of what is still to download (the plan's 2 GB)
WORDS = {
    "queued": "Waiting for the chat model to finish.",
    "downloading": "Downloading the model.",
    "paused": "Paused. What is already downloaded is kept.",
    "checking": "Checking the file.",
    "done": "The model is ready.",
    "cancelled": "Cancelled.",
    "skipped": "Skipped for now. What was downloaded is kept.",
    "gone": "The model file is gone. Download it again.",
    "restart": "The download stopped when Margin closed. It carries on where it stopped.",
    "incomplete": "The download did not finish. Try again to carry on where it stopped.",
    "low-disk": "Margin paused the download because this computer is almost out of space. Free some space and it will carry on where it stopped.",
}


@dataclass
class Item:
    role: str
    entry: model_catalog.CatalogEntry
    folder: Path
    state: str = "queued"
    done: int = 0
    base: int = 0
    began: float = 0.0
    message: str = ""
    verified: set[str] = field(default_factory=set)
    stop: threading.Event = field(default_factory=threading.Event)
    finalizing: bool = False  # the finished files are being recorded: a cancel waits (it would leave a listed model with no files)
    use: bool = True  # False: a download from the Models screen (change mode): it is installed, never named in server.env, and the running model keeps running

    @property
    def files(self) -> tuple[model_catalog.CatalogFile, ...]:
        """Every file the item fetches and checks: the shards, then the model's own drafter and vision file (docs/plans/change-model.md 3.3). Each has its own sha256."""
        return self.entry.files + tuple(f for f in (self.entry.drafter, self.entry.vision) if f is not None)

    @property
    def total(self) -> int:
        return sum(f.bytes for f in self.files)

    def part(self, name: str) -> Path:
        return self.folder / (name + ".part")

    def have(self) -> int:
        """Bytes already on disk that count: verified files whole, the rest as far as their .part goes."""
        got = 0
        for f in self.files:
            final = self.folder / f.name
            if f.name in self.verified and final.is_file() and final.stat().st_size == f.bytes:
                got += f.bytes
            elif self.part(f.name).is_file():
                got += min(self.part(f.name).stat().st_size, f.bytes)
        return got

    def on_disk(self) -> bool:
        """Every MODEL file of the entry (its shards) is there, whole: a finished item whose file was deleted or moved by hand is not. The drafter and vision file are not asked for:
        a model finished before they were downloaded with it (an install from before S5) is still a finished model, and a missing extra is only left out (model_switch.py)."""
        return all((self.folder / f.name).is_file() and (self.folder / f.name).stat().st_size == f.bytes for f in self.entry.files)

    def remove_files(self, keep: frozenset[str] = frozenset()) -> None:
        """Delete every part and every finished file of this item (a cancelled download that is thrown away). A name in `keep` (a file the running model, the next start
        or another installed model uses) is never deleted: only its half-written part goes."""
        for f in self.files:
            self.part(f.name).unlink(missing_ok=True)
            if f.name not in keep:
                (self.folder / f.name).unlink(missing_ok=True)
        self.verified.clear()
        self.done = 0

    def status(self, now: float) -> dict[str, object]:
        elapsed = now - self.began
        speed = int((self.done - self.base) / elapsed) if self.state == "downloading" and elapsed > 0 else 0
        left = int((self.total - self.done) / speed) if speed > 0 else None
        path = str(self.folder / self.entry.files[0].name) if self.state == "done" and self.use else None  # a change-mode model is not "the" model: no path is given out
        return {
            "state": self.state, "id": self.entry.id, "label": self.entry.label, "use": self.use, "doneBytes": self.done, "totalBytes": self.total, "bytesPerSecond": speed,
            "secondsLeft": left, "message": self.message or WORDS.get(self.state, ""), "path": path,
        }

    def saved(self) -> dict[str, object]:
        """The part of firstrun.json for this item."""
        return {"id": self.entry.id, "file": self.entry.files[0].name, "source": "download", "state": self.state, "verified": sorted(self.verified), **({} if self.use else {"use": False})}
