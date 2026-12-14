"""One item of the first-run download queue: the chat model or the summary helper, each a catalog entry of one or more files (downloads_api.py, C-90 step 2)."""

from __future__ import annotations

import threading
from dataclasses import dataclass, field
from pathlib import Path

from . import model_catalog

ROLES = ("chat", "summary")  # the order they download in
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

    @property
    def total(self) -> int:
        return self.entry.bytes

    def part(self, name: str) -> Path:
        return self.folder / (name + ".part")

    def have(self) -> int:
        """Bytes already on disk that count: verified files whole, the rest as far as their .part goes."""
        got = 0
        for f in self.entry.files:
            final = self.folder / f.name
            if f.name in self.verified and final.is_file() and final.stat().st_size == f.bytes:
                got += f.bytes
            elif self.part(f.name).is_file():
                got += min(self.part(f.name).stat().st_size, f.bytes)
        return got

    def on_disk(self) -> bool:
        """Every file of the entry is there, whole (a finished item whose file was deleted or moved by hand is not)."""
        return all((self.folder / f.name).is_file() and (self.folder / f.name).stat().st_size == f.bytes for f in self.entry.files)

    def remove_files(self) -> None:
        """Delete every part and every finished file of this item (a cancelled download that is thrown away)."""
        for f in self.entry.files:
            self.part(f.name).unlink(missing_ok=True)
            (self.folder / f.name).unlink(missing_ok=True)
        self.verified.clear()
        self.done = 0

    def status(self, now: float) -> dict[str, object]:
        elapsed = now - self.began
        speed = int((self.done - self.base) / elapsed) if self.state == "downloading" and elapsed > 0 else 0
        left = int((self.total - self.done) / speed) if speed > 0 else None
        path = str(self.folder / self.entry.files[0].name) if self.state == "done" else None
        return {
            "state": self.state, "id": self.entry.id, "doneBytes": self.done, "totalBytes": self.total, "bytesPerSecond": speed,
            "secondsLeft": left, "message": self.message or WORDS.get(self.state, ""), "path": path,
        }

    def saved(self) -> dict[str, object]:
        """The part of firstrun.json for this item."""
        return {"id": self.entry.id, "file": self.entry.files[0].name, "source": "download", "state": self.state, "verified": sorted(self.verified)}
