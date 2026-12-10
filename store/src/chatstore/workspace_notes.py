"""The working notes of a project: `notes.md` and `notes/<folder>.md` in the project's own workspace folder (docs/plans/workspaces.md D4, D25, W5).

    ~/.margin/workspaces/<workspace>/
        notes.md            the current state of the project: goal, plan, decisions, commands that work. The assistant keeps it with its own file tools; it is loaded by memory.py into the chats of THIS project only.
        notes/<folder>.md   what is true of one attached folder only
        history/            a copy of notes.md taken at every compaction of any chat in the project (`snapshot`), and the full copy memory.py saves before it cuts a long note

This module replaces `worknotes.py`, which kept one `NOTES.md` per FOLDER in an app-wide place: every chat on that folder shared it whatever project it was in. Nothing here writes
a `NOTES.md` any more. The only reader of the old file is `legacy_block`, for a chat that has no workspace yet (stored before workspaces, until the migration places it): it shows
what was written, read-only, and creates nothing. The migration (`workspaces_migrate.py`) renames the old file to `notes.md` and `notes/history/` to `history/`.
"""

from __future__ import annotations

import re
import shutil
import time
from pathlib import Path

from .memory_scopes import inside
from .workspaces_plan import legacy_folder_dir

MAX_LEGACY_CHARS = 6000
TEMPLATE = """# Working notes

(Kept by the assistant for this project. Keep it short. Move finished items to notes/<topic>.md and leave a one-line pointer under Pointers.)

## Goal

## Plan / TODO

## Decisions

## Commands that work

## Files changed

## Pointers
"""
SNAPSHOT_NAME = re.compile(r"notes-\d{8}-\d{6}-.+\.md")  # what `snapshot` writes; the loader's own full copies (`notes-<hash>.md`) are not matched
TOO_LONG_MARK = "[the old NOTES.md is too long"  # ends the legacy block when it was cut (workspace.py reads it to mark the part `cut`)
LEGACY_INSTRUCTIONS = (
    "These are the old working notes of this folder, written before projects existed. Treat them as read-only: the file tools can reach {notes}, but it is not yours to change, so never edit it. "
    "To keep something for later, tell the person to make this chat a project."
)


def ensure(directory: Path) -> Path | None:
    """Make the notes of a project's workspace folder: `notes.md` from the template when it has none (never over a file that is there), and `notes/`, `history/`.
    None when `directory` is not a workspace folder (no `workspace.json`) or its notes are a link."""
    if not (directory / "workspace.json").is_file() or (directory / "notes.md").is_symlink():
        return None
    for sub in ("notes", "history"):
        (directory / sub).mkdir(parents=True, exist_ok=True)
    notes = directory / "notes.md"
    if not notes.exists():
        notes.write_text(TEMPLATE, encoding="utf-8")
    return notes


def is_template(text: str) -> bool:
    """The template as it was made, nothing written yet: the loader leaves it out of the prompt."""
    return text.strip() == TEMPLATE.strip()


def snapshot(directory: Path, label: str) -> Path | None:
    """Copy `notes.md` into `history/` unless it is empty, the template, or the same as the newest copy. Returns the copy. Never reads or writes outside `directory`."""
    notes = directory / "notes.md"
    if not inside(notes, directory):
        return None
    text = notes.read_text(encoding="utf-8", errors="replace")
    if not text.strip() or is_template(text):
        return None
    history = directory / "history"
    history.mkdir(parents=True, exist_ok=True)
    newest = sorted(p for p in history.iterdir() if SNAPSHOT_NAME.fullmatch(p.name))[-1:]
    if newest and newest[0].read_text(encoding="utf-8", errors="replace") == text:
        return None
    safe = re.sub(r"[^A-Za-z0-9_-]+", "-", label)[:30] or "snapshot"
    target = history / f"notes-{time.strftime('%Y%m%d-%H%M%S')}-{safe}.md"
    shutil.copyfile(notes, target)
    return target


def legacy_notes_file(base: Path, folder: Path) -> Path:
    return legacy_folder_dir(base, folder) / "NOTES.md"


def legacy_allowed(base: Path, folder: Path) -> list[Path]:
    """What the file tools of a chat with no workspace may reach of the old notes of its own folder: that one folder, only when it exists. Never a workspace's notes."""
    directory = legacy_folder_dir(base, folder)
    return [directory] if directory.is_dir() and not directory.is_symlink() else []


def legacy_block(base: Path, folder: Path) -> str:
    """The old `NOTES.md` of this folder as text for the system message, read-only; empty when there is none. Nothing is created and nothing is copied."""
    notes = legacy_notes_file(base, folder)
    if not inside(notes, notes.parent):
        return ""
    text = notes.read_text(encoding="utf-8", errors="replace").strip()
    if not text:
        return ""
    parts = [f"## Old working notes ({notes})", "", LEGACY_INSTRUCTIONS.format(notes=notes), ""]
    if len(text) > MAX_LEGACY_CHARS:
        parts += [text[:MAX_LEGACY_CHARS], "", f"{TOO_LONG_MARK} ({len(text)} characters): only the first {MAX_LEGACY_CHARS} are shown.]"]
    else:
        parts.append(text)
    return "\n".join(parts)
