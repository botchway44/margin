"""A folder the user is working in, described for the model (several can be attached to one workspace: memory_folders.py joins them under one cap).

The desktop app lets you pick a folder. The model then needs to know three things without being
asked: where the folder is (so its file tools get real paths), what is in it (a short map), and what
the project says about itself (AGENTS.md, CLAUDE.md, README.md). This builds that text.

Rules that keep it safe and cheap:
- Everything is size-capped, so a huge repo cannot flood the context.
- Build and cache folders are skipped (node_modules, .git, ...), and secret-looking files are never
  read (the map lists names only for them as "(not read)").
- The text is the same on every call while the folder is unchanged, so the model server can reuse its cache.
"""

from __future__ import annotations

import json
import os
import subprocess
from pathlib import Path

from .limits import FOLDER_DESCRIPTION_MAX_CHARS, FOLDER_GUIDE_MAX_CHARS, FOLDER_TREE_DEPTH, FOLDER_TREE_LINES
from .textunits import utf16_len

SKIP_DIRS = {
    ".git", "node_modules", ".venv", "venv", "__pycache__", "dist", "build", ".next", "target",
    ".cache", ".pytest_cache", ".mypy_cache", ".ruff_cache", ".idea", ".gradle", "Pods",
}
GUIDE_FILES = ("AGENTS.md", "CLAUDE.md", "README.md")
MAX_GUIDE_CHARS = FOLDER_GUIDE_MAX_CHARS  # the numbers live in limits.py (served by GET /api/defaults)
MAX_TOTAL_CHARS = FOLDER_DESCRIPTION_MAX_CHARS
MAX_TREE_LINES = FOLDER_TREE_LINES
TREE_DEPTH = FOLDER_TREE_DEPTH
CUT_MARKER = "\n[working folder notes cut off]"  # what the size limit appends; the parts and their tests match it by this name
SECRET_NAMES = {".env", ".npmrc", ".pypirc", "id_rsa", "id_ed25519", "credentials.json"}


def _looks_secret(name: str) -> bool:
    lower = name.lower()
    return (
        lower in SECRET_NAMES
        or lower.startswith(".env")
        or lower.endswith((".pem", ".key", ".p12", ".pfx"))
        or "secret" in lower
    )


def _tree(root: Path) -> list[str]:
    lines: list[str] = []

    def walk(folder: Path, depth: int) -> None:
        try:
            entries = sorted(folder.iterdir(), key=lambda p: (not p.is_dir(), p.name.lower()))
        except OSError:
            return
        for entry in entries:
            if len(lines) >= MAX_TREE_LINES:
                return
            if entry.name == ".DS_Store" or (entry.is_dir() and entry.name in SKIP_DIRS):
                continue
            indent = "  " * depth
            if entry.is_symlink():
                lines.append(f"{indent}{entry.name} (link)")
            elif entry.is_dir():
                lines.append(f"{indent}{entry.name}/")
                if depth + 1 < TREE_DEPTH:
                    walk(entry, depth + 1)
            else:
                note = " (not read)" if _looks_secret(entry.name) else ""
                lines.append(f"{indent}{entry.name}{note}")

    walk(root, 0)
    if len(lines) >= MAX_TREE_LINES:
        lines.append("... (more files, use the file tools to look)")
    return lines


def _git(root: Path) -> str:
    if not (root / ".git").exists():
        return "not a git repository"

    def run(*args: str) -> str:
        try:
            done = subprocess.run(
                ["git", "-C", str(root), *args], capture_output=True, text=True, timeout=5, check=False
            )
            return done.stdout.strip()
        except (OSError, subprocess.TimeoutExpired):
            return ""

    branch = run("symbolic-ref", "--short", "HEAD") or run("rev-parse", "--short", "HEAD") or "unknown branch"
    changed = [line for line in run("status", "--short").splitlines() if line]
    state = "clean" if not changed else f"{len(changed)} changed files"
    return f"branch {branch}, {state}"


def _inside_private(path: Path, private: Path | None) -> bool:
    """A guide file (README.md and the like) whose real place is inside, or is, the app's data folder: a link to another workspace's notes. It is never read.
    A link to another file of the project itself (CLAUDE.md -> AGENTS.md) is fine."""
    if private is None:
        return False
    real, base = os.path.realpath(path), os.path.realpath(private)
    return real == base or real.startswith(base.rstrip("/") + "/")


def _sections(root: Path, label: str | None = None, private: Path | None = None, heading: str | None = None) -> list[tuple[str, Path | None, str]]:
    """The pieces of the description, in order: (name, the file it came from or None, text). `label` names a folder of a chat's folder list (several can be
    described together, under the `heading` given); without it the text is the one the opened folder always had."""
    if label is None:
        first = (
            f"## Working folder\n\nThe user opened this folder: {root}\n"
            f"Git: {_git(root)}\n"
            "Use this absolute path with your file tools. Read files before you change them. "
            "Do not touch anything outside this folder unless the user asks."
        )
    else:  # the "outside these folders" line is said once, in the list's header (memory_folders.py)
        first = f"{heading or f'## Folder: {label}'}\n\n{root}\nGit: {_git(root)}\nUse this absolute path with your file tools. Read files before you change them."
    sections: list[tuple[str, Path | None, str]] = [
        ("Working folder", None, first),
        ("Map", None, "## Map (two levels)\n\n" + "\n".join(_tree(root))),
    ]
    for name in GUIDE_FILES:
        path = root / name
        if path.is_file() and not _inside_private(path, private):
            try:
                text = path.read_text(encoding="utf-8", errors="replace").strip()
            except OSError:
                continue
            if len(text) > MAX_GUIDE_CHARS:
                text = text[:MAX_GUIDE_CHARS] + f"\n[{name} cut off at {MAX_GUIDE_CHARS} characters]"
            sections.append((name, path, f"## {name} (written by the project)\n\n{text}"))
    return sections


def describe_parts(root: Path, notes_base: Path | None = None, limit: int = MAX_TOTAL_CHARS, label: str | None = None, private: Path | None = None, heading: str | None = None) -> tuple[str, list[dict[str, object]]]:
    """-> (the text for the system message, one entry per piece of it). The entries cover the text exactly, in order, with no gap:
    {scope: "folder", file: name, path: the project file or None, start, end, cut}; start and end are UTF-16 offsets into the text
    (see textunits.py). The last piece the size limit reaches is marked `cut` and takes the cut-off line."""
    root = root.expanduser()
    if not root.is_dir():
        return "", []
    root = root.resolve()
    sections = _sections(root, label, private, heading)
    text = "\n\n".join(body for _, _, body in sections)
    # character offset where each section's separator-and-text begins
    starts: list[int] = []
    at = 0
    for index, (_, _, body) in enumerate(sections):
        starts.append(at)
        at += len(body) + (2 if index < len(sections) - 1 else 0)
    cut_here = len(text) > limit
    if cut_here:
        text = text[:limit] + CUT_MARKER
    pieces: list[dict[str, object]] = []
    for index, (name, path, _) in enumerate(sections):
        if cut_here and starts[index] >= limit:
            break
        reaches = starts[index + 1] if index + 1 < len(sections) else len(text)
        last_here = cut_here and (index + 1 == len(sections) or starts[index + 1] >= limit)
        end = len(text) if last_here else reaches
        pieces.append({"scope": "folder", "file": name, "path": str(path) if path else None, "start": utf16_len(text[: starts[index]]), "end": utf16_len(text[:end]), "cut": bool(last_here)})
    if notes_base is not None:
        from .workspace_notes import TOO_LONG_MARK, legacy_block

        block = legacy_block(notes_base, root)  # the old NOTES.md of this very folder, read-only, only when there is one: nothing is created
        if block:
            start = utf16_len(text)
            text += "\n\n" + block
            pieces.append({"scope": "notes", "file": "NOTES.md", "path": None, "start": start, "end": utf16_len(text), "cut": TOO_LONG_MARK in block})
    return text, pieces


def describe(root: Path, notes_base: Path | None = None) -> str:
    """The text for the system message. Empty if the folder does not exist.

    With notes_base, the OLD working notes of this folder (`NOTES.md`, workspace_notes.legacy_block: read-only, only for a chat with no workspace yet) are added after the
    size limit is applied, so a long project README can never crowd them out. A project's own notes are loaded by memory.py, not here."""
    return describe_parts(root, notes_base)[0]


class WorkspaceFile:
    """Remembers the chosen folder (and recent ones) in a small JSON file."""

    def __init__(self, path: Path):
        self.path = path

    def _read(self) -> dict:
        try:
            data = json.loads(self.path.read_text(encoding="utf-8"))
            return data if isinstance(data, dict) else {}
        except (OSError, json.JSONDecodeError):
            return {}

    def current(self) -> str | None:
        value = self._read().get("path")
        return value if isinstance(value, str) and Path(value).is_dir() else None

    def saved(self) -> str | None:
        """The folder that was opened, even when it is gone now (current() then says none). Nothing forgets it until the person decides."""
        value = self._read().get("path")
        return value if isinstance(value, str) else None

    def recent(self) -> list[str]:
        items = self._read().get("recent", [])
        return [p for p in items if isinstance(p, str) and Path(p).is_dir()][:8]

    def set(self, folder: str) -> str:
        resolved = Path(folder).expanduser()
        if not resolved.is_absolute() or not resolved.is_dir():
            raise ValueError(f"not an existing folder: {folder}")
        value = str(resolved.resolve())
        recent = [value] + [p for p in self.recent() if p != value]
        self.path.parent.mkdir(parents=True, exist_ok=True)
        self.path.write_text(json.dumps({"path": value, "recent": recent[:8]}), encoding="utf-8")
        return value

    def clear(self) -> None:
        data = self._read()
        data.pop("path", None)
        self.path.parent.mkdir(parents=True, exist_ok=True)
        self.path.write_text(json.dumps(data), encoding="utf-8")
