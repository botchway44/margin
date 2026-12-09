"""Where every chat keeps its files: ONE place that names the paths (memory v2, docs/plans/memory-v2.md section 3.1).

    <data>/me/                       what the model learns about the PERSON (rules.md, progress.md, notes.md, ME.md)
    <data>/chats/<chat>/             one folder per chat: CHAT.md, rules.md, progress.md, notebook/, episodes/, and the
                                     files the model works on (they stay where they are for existing chats)
    <data>/index/                    derived search files; may be deleted and rebuilt from the folders

A prompt loads `me/` and the ONE chat's folder, never another chat's. The folders used to be spread out
(`notebooks/<chat>`, `episodes/<chat>`, `memory/`); `migrate_chat` moves ONE chat's folders by rename the first time the
chat is opened (nothing is copied or rewritten, a link is left at the old path) and `ensure_me` copies the old notes.
Both are safe to run again.
"""

from __future__ import annotations

import os
import re
import threading
from dataclasses import dataclass, field
from pathlib import Path

SAFE_ID = re.compile(r"^[A-Za-z0-9_-]{1,80}$")
ME_FILES = ("rules.md", "progress.md")
MOVED_NOTE = "MOVED.txt"


class BadChatId(ValueError):
    pass


def check_id(conv: object) -> str:
    if not isinstance(conv, str) or not SAFE_ID.match(conv):
        raise BadChatId("bad conversation id")
    return conv


@dataclass(frozen=True)
class ChatDirs:
    chats: Path
    me: Path
    index: Path
    legacy_notebooks: Path | None = None
    legacy_episodes: Path | None = None
    legacy_memory: Path | None = None
    _moved: set[str] = field(default_factory=set, compare=False, repr=False)
    _lock: threading.Lock = field(default_factory=threading.Lock, compare=False, repr=False)

    @classmethod
    def at(cls, root: Path) -> ChatDirs:
        """The standard layout under one data folder (the old folders are at their old places, for the migration)."""
        return cls(root / "chats", root / "me", root / "index", root / "notebooks", root / "episodes", root / "memory")

    @property
    def root(self) -> Path:
        return self.chats.parent

    def chat(self, conv: object) -> Path:
        return self.chats / check_id(conv)

    def notebook(self, conv: object) -> Path:
        """The chat's notebook folder. The first time a chat is asked for, its old folders are moved here."""
        self.migrate_chat(conv)
        return self.chat(conv) / "notebook"

    def episodes(self, conv: object) -> Path:
        self.migrate_chat(conv)
        return self.chat(conv) / "episodes"

    def episodes_where_it_is(self, conv: object) -> Path:
        """The chat's episodes folder wherever it is now, WITHOUT moving anything (a search across every chat must not
        migrate every chat)."""
        new = self.chat(conv) / "episodes"
        old = self.legacy_episodes / check_id(conv) if self.legacy_episodes else None
        return old if not new.exists() and old is not None and old.is_dir() else new

    def chat_ids_with_episodes(self) -> list[str]:
        ids: set[str] = set()
        if self.chats.is_dir():
            ids |= {p.name for p in self.chats.iterdir() if SAFE_ID.match(p.name) and (p / "episodes").is_dir()}
        if self.legacy_episodes is not None and self.legacy_episodes.is_dir():
            ids |= {p.name for p in self.legacy_episodes.iterdir() if SAFE_ID.match(p.name) and p.is_dir()}
        return sorted(ids)

    def output_globs(self) -> list[tuple[Path, str]]:
        """Where copies of saved tool outputs live (ledger.py): (folder, glob) pairs, new place first."""
        found = [(self.chats, "*/episodes/outputs")]
        if self.legacy_episodes is not None:
            found.append((self.legacy_episodes, "*/outputs"))
        return found

    def allowed_for(self, conv: object) -> list[Path]:
        """What the model's file tools may reach in the app's private folder: `me/` and THIS chat's folder, nothing else."""
        return [self.me, self.chat(conv)]

    # --- migration ---

    def migrate_chat(self, conv: object) -> list[str]:
        """Move one chat's `notebooks/<chat>` and `episodes/<chat>` into `chats/<chat>/` by rename, leave a link at the old
        path, and return what was done. Idempotent. Never overwrites: when both places hold a folder, nothing moves."""
        conv = check_id(conv)
        if conv in self._moved:
            return []
        with self._lock:
            if conv in self._moved:
                return []
            done: list[str] = []
            for legacy, name in ((self.legacy_notebooks, "notebook"), (self.legacy_episodes, "episodes")):
                if legacy is None:
                    continue
                old, new = legacy / conv, self.chat(conv) / name
                if old.is_symlink() or not old.is_dir() or new.exists():
                    continue
                new.parent.mkdir(parents=True, exist_ok=True)
                os.rename(old, new)  # one disk: atomic, nothing is copied
                try:
                    os.symlink(os.path.relpath(new, old.parent), old)  # relative, so the link survives the data folder being moved; older code and remembered paths still find it
                except OSError:
                    pass
                done.append(f"{legacy.name}/{conv} -> chats/{conv}/{name}")
            self._moved.add(conv)
            return done

    def ensure_me(self) -> list[str]:
        """Copy the old `memory/rules.md` and `memory/progress.md` into `me/` (never over a file already there), and leave a
        note beside the old files saying where the live copy is. The old files stay as a backup."""
        copied: list[str] = []
        old = self.legacy_memory
        if old is None or not old.is_dir() or (old / MOVED_NOTE).exists():
            return copied  # done once: a file the person later deletes from me/ is not brought back
        for name in ME_FILES:
            source, target = old / name, self.me / name
            if source.is_file() and not target.exists():
                self.me.mkdir(parents=True, exist_ok=True)
                target.write_bytes(source.read_bytes())
                copied.append(name)
        if copied:
            note = old / MOVED_NOTE
            if not note.exists():
                note.write_text(f"These notes moved. The live copies are in {self.me}. These files are kept as a backup and are no longer read.\n", encoding="utf-8")
        return copied
