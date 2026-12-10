"""Working memory for a folder: notes the assistant keeps with its own file tools.

    ~/.margin/workspaces/<folder name>-<hash>/          the old layout, until workspaces_migrate.py renames it
        NOTES.md            the current state: goal, plan, decisions, commands that work. (Loaded into a chat only when it has no workspace yet; see memory_folders.py.)
        notes/history/      a copy of NOTES.md taken at every compaction (and before it is cut short)
        notes/              topic files the assistant moves finished items into
        work/               scratch files, drafts, logs
    ~/.margin/workspaces/<workspace>/                   the workspace that has the folder attached (docs/plans/workspaces.md)
        notes.md  history/  notes/                      the same notes, in the workspace's own folder (workspaces.find_by_folder)

It lives outside the repo (nothing is added to a project, nothing ends up in a commit) and outside
the chat (compaction cannot touch it). Since W3 these notes are loaded only for a chat with no workspace yet, from its own `cwd` folder (memory_folders.legacy_folder); they were app-wide before, so two projects on one folder shared them: a project's `notes.md` and `notes/<folder>.md` are loaded by memory.py into the chats of that project only. This module still writes the template and the compaction snapshot until W5 retires it.

NOTES.md goes into the prompt up to a size cap. If it is longer, a full copy is saved first, only the
start is shown and the model is told to tidy it: move finished items to topic files, leave pointers.
Nothing is ever deleted or rewritten by the app.
"""

from __future__ import annotations

import hashlib
import re
import shutil
import time
from pathlib import Path

from .workspaces import attached_workspace

MAX_PROMPT_CHARS = 6000
TEMPLATE = """# Working notes

(Kept by the assistant for this folder. Keep it short. Move finished items to notes/<topic>.md and leave a one-line pointer under Pointers.)

## Goal

## Plan / TODO

## Decisions

## Commands that work

## Files changed

## Pointers
"""
INSTRUCTIONS = (
    "These are your own working notes for this folder. They are loaded at the start of every chat that opens it, "
    "and compaction never touches them. Keep {notes} up to date with your file tools: the goal, the plan and "
    "TODO, decisions, commands that worked (with the folder to run them in), and files you changed. Update it "
    "after finishing a step and before a long task ends. Keep it short (under about 60 lines): when it grows, "
    "move finished items into {dir}/notes/<topic>.md and leave a one-line pointer. Put bigger things (logs, "
    "drafts, scratch scripts) in {dir}/work/. Never delete notes; move them."
)


def legacy_folder_dir(base: Path, folder: Path) -> Path:
    """Where the notes of a folder were before workspaces: `<folder name>-<hash of its real path>`."""
    resolved = str(folder.expanduser().resolve())
    name = re.sub(r"[^A-Za-z0-9._-]+", "-", Path(resolved).name).strip("-")[:40] or "folder"
    return base / f"{name}-{hashlib.sha1(resolved.encode()).hexdigest()[:8]}"


def _workspace_of(base: Path, folder: Path) -> str | None:
    return attached_workspace(base, folder)


def folder_dir(base: Path, folder: Path) -> Path:
    """The folder holding this folder's notes: the workspace that has it attached, else the old `<name>-<hash>` folder."""
    ws = _workspace_of(base, folder)
    return base / ws if ws else legacy_folder_dir(base, folder)


def _is_workspace(directory: Path) -> bool:
    return (directory / "workspace.json").is_file()


def notes_file(directory: Path) -> Path:
    return directory / ("notes.md" if _is_workspace(directory) else "NOTES.md")


def history_dir(directory: Path) -> Path:
    return directory / ("history" if _is_workspace(directory) else "notes/history")


def allowed_paths(base: Path, folder: Path) -> list[Path]:
    """What the model's file tools may reach for this folder's notes. A workspace also holds other chats' folders, so only the notes themselves."""
    directory = folder_dir(base, folder)
    if not _is_workspace(directory):
        return [directory]
    return [directory / "notes.md", directory / "notes", directory / "history"]


def ensure(base: Path, folder: Path) -> Path:
    directory = folder_dir(base, folder)
    if _is_workspace(directory):
        for sub in ("notes", "history"):
            (directory / sub).mkdir(parents=True, exist_ok=True)
    else:
        for sub in ("notes/history", "work"):
            (directory / sub).mkdir(parents=True, exist_ok=True)
    notes = notes_file(directory)
    if not notes.exists():
        notes.write_text(TEMPLATE, encoding="utf-8")
    return directory


def snapshot(directory: Path, label: str) -> Path | None:
    """Copy the notes (NOTES.md, or notes.md in a workspace) into the history folder unless it is the same as the newest copy. Returns the copy."""
    notes = notes_file(directory)
    if not notes.is_file() or not notes.read_text(encoding="utf-8").strip():
        return None
    history = history_dir(directory)
    history.mkdir(parents=True, exist_ok=True)
    newest = sorted(history.glob("NOTES-*.md"))[-1:] 
    if newest and newest[0].read_text(encoding="utf-8") == notes.read_text(encoding="utf-8"):
        return None
    safe = re.sub(r"[^A-Za-z0-9_-]+", "-", label)[:30] or "snapshot"
    target = history / f"NOTES-{time.strftime('%Y%m%d-%H%M%S')}-{safe}.md"
    shutil.copyfile(notes, target)
    return target


TOO_LONG_MARK = "[NOTES.md is too long"  # starts the line that says the notes were cut (workspace.py reads it to mark the part `cut`)


def prompt_block(base: Path, folder: Path) -> str:
    """The notes as text for the system message (empty if the folder has none yet)."""
    directory = ensure(base, folder)
    notes = notes_file(directory)
    text = notes.read_text(encoding="utf-8").strip()
    instructions = INSTRUCTIONS.format(notes=notes, dir=directory)
    if _is_workspace(directory):  # a workspace has no scratch folder of its own: each chat has one
        instructions = instructions.replace(f"in {directory}/work/", "in this chat's own work folder")
    parts = [f"## Working notes ({notes})", "", instructions, ""]
    if len(text) > MAX_PROMPT_CHARS:
        copy = snapshot(directory, "too-long")
        shown = text[:MAX_PROMPT_CHARS]
        saved = f" A full copy is in {copy}." if copy else " A full copy is in notes/history/."
        parts += [shown, "", f"{TOO_LONG_MARK} ({len(text)} characters): only the first {MAX_PROMPT_CHARS} are shown. "
                  f"Tidy it now: move finished items into topic files and leave one-line pointers.{saved}]"]
    else:
        parts.append(text)
    return "\n".join(parts)
