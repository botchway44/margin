"""The lines the person refused, removed or undid (me/history/consolidate/declined.json), kept apart from the change records so tidying old records never makes a refusal forgotten."""

from __future__ import annotations

import json
from collections.abc import Callable
from pathlib import Path

from .chatdirs import ChatDirs
from .limits import CONSOLIDATE_DECLINE_DAYS
from .memory_notes import _lock, _plain_folder
from .pins import fold_words
from .safefile import write_private

FOLDER = "consolidate"


class DeclinedLines:
    """Mixed into me_changes.Changes, which holds `dirs`, `clock` and `folder`."""

    dirs: ChatDirs
    clock: Callable[[], float]

    @property
    def folder(self) -> Path:
        return self.dirs.me_history() / FOLDER

    @property
    def declined_file(self) -> Path:
        return self.folder / "declined.json"

    def _declined_all(self) -> list[dict]:
        try:
            data = json.loads(self.declined_file.read_text(encoding="utf-8"))
        except (OSError, ValueError):
            return []
        return [d for d in data if isinstance(d, dict) and isinstance(d.get("words"), str)] if isinstance(data, list) else []

    def decline(self, text: str, why: str) -> None:
        """Remember a line the person refused ("keep" on a proposal: for good) or took back (Undo, Remove: for CONSOLIDATE_DECLINE_DAYS days, so a good line that had to
        go with a bad run is offered again later). Kept apart from the change records, so tidying old records never makes a refusal forgotten."""
        words = " ".join(fold_words(text))
        if not words:
            return
        _plain_folder(self.dirs, self.dirs.me_history(), "the folder of old copies")
        _plain_folder(self.dirs, self.folder, "the folder of consolidation records")
        self.dirs.me_history().mkdir(mode=0o700, parents=True, exist_ok=True)
        self.folder.mkdir(mode=0o700, exist_ok=True)
        with _lock(self.declined_file):
            kept = [d for d in self._declined_all() if d["words"] != words] + [{"words": words, "why": why, "at": self.clock()}]
            write_private(self.declined_file, json.dumps([d for d in kept if d.get("why") == "kept"] + [d for d in kept if d.get("why") != "kept"][-500:]).encode("utf-8"))

    def declined(self) -> set[tuple[str, ...]]:
        """The lines (as folded words) not to offer now: refused for good, or taken back less than CONSOLIDATE_DECLINE_DAYS days ago."""
        now = self.clock()
        return {tuple(d["words"].split()) for d in self._declined_all() if d.get("why") == "kept" or now - float(d.get("at") or 0) < CONSOLIDATE_DECLINE_DAYS * 86400}

    def ever_declined(self) -> set[tuple[str, ...]]:
        """Every line the person ever refused, removed or undid, whatever its age: a line LIKE one of these is never written without asking (me_sort.like_refused)."""
        return {tuple(d["words"].split()) for d in self._declined_all()}
