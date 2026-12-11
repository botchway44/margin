"""The project folders the llama-server profile (`llama_profile.py`) allows writes in (Opus review of #499, round 2).

The profile denies every write and allows back only temp, the devices and these folders, so a program that looks in some other place of home for code to run
(`~/Library/Python/*/site-packages`, `~/.claude`, `~/.cache/uv`, ...) is never written to, without that place being listed. The profile is fixed when the server
starts, so the folders are the ones the store already knows then, read from its own files (nothing is asked of the page):

- the open folder and the recent ones (`workspace.json`);
- the folders attached to any workspace, "always allow" included (`workspaces/<ws>/folders.json`);
- `MARGIN_WRITABLE_DIRS`, colon separated, for a folder the person names.

Git worktrees of those folders are writable too (C-285): each one `git worktree list` names that points back to the repository, and a folder that holds nothing but such
worktrees (so one made there later needs no restart). They pass the same checks below; git runs here with a clean environment and no hook or config command (`llama_worktrees.py`).
A folder chosen after the server started is not writable for llama-server's own file tools until it is restarted; the fenced shell and the card are not affected.
Never allowed: `/`, the home folder or a folder holding it, the data folder, a folder holding it or inside it, and a name `sbpl_quote` refuses.
"""

from __future__ import annotations

import json
import os
from pathlib import Path

from .chatdirs import ChatDirs
from .fence_profile import ProfileError, sbpl_quote
from .llama_worktrees import listed_worktrees, whole_parents


def _real(path: str) -> Path:
    return Path(os.path.realpath(path))


def _inside(inner: Path, outer: Path) -> bool:
    return inner == outer or outer in inner.parents


def _read(path: Path) -> object:
    try:
        return json.loads(path.read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return None


def _candidates(data_dir: Path) -> list[str]:
    found: list[str] = []
    state = _read(data_dir / "workspace.json")
    if isinstance(state, dict):
        recent = state.get("recent")
        found += [p for p in [state.get("path"), *(recent if isinstance(recent, list) else [])] if isinstance(p, str)]
    spaces = ChatDirs.at(data_dir).workspaces  # the one place that builds the data folder's paths
    try:
        folders_files = sorted(spaces.glob("*/folders.json"))
    except OSError:
        folders_files = []
    for file in folders_files:
        body = _read(file)
        items = body.get("folders") if isinstance(body, dict) else None
        found += [item["path"] for item in items if isinstance(item, dict) and isinstance(item.get("path"), str)] if isinstance(items, list) else []
    found += [p for p in os.environ.get("MARGIN_WRITABLE_DIRS", "").split(":") if p]
    return found


def _safe(text: str, data: Path, user: Path) -> Path | None:
    """The real path of `text` when it is an existing folder that may be allowed, else None."""
    if not text.startswith("/") or not os.path.isdir(text):
        return None
    folder = _real(text)
    if str(folder) == "/" or _inside(user, folder) or _inside(folder, data) or _inside(data, folder):
        return None
    try:
        sbpl_quote(str(folder))
    except ProfileError:
        return None
    return folder


def _guarded(data: Path, home: Path, code_dirs: list[str]) -> list[Path]:
    """Every path the profile refuses writes in (login files, key and program folders of home, launch agents, code folders, the data folder)."""
    from .llama_profile import HOME_FOLDERS, LAUNCH_FOLDERS, LOGIN_FILES  # here: llama_profile imports this module

    return [data, *(home / r for r in HOME_FOLDERS), *(home / n for n in LOGIN_FILES), *LAUNCH_FOLDERS, *(_real(c) for c in code_dirs if c.startswith("/"))]


def project_folders(data_dir: Path, home: Path, extra: list[str] | None = None, code_dirs: list[str] | None = None) -> list[Path]:
    """The real path of each folder above (and each of `extra`, a command-line list) that exists and is safe to allow, without repeats, then the git worktrees of each (C-285)."""
    data, user = _real(str(data_dir)), _real(str(home))
    out: list[Path] = []
    for text in [*_candidates(data_dir), *(extra or [])]:
        folder = _safe(text, data, user)
        if folder is not None and folder not in out:
            out.append(folder)
    guarded = _guarded(data, user, code_dirs or [])
    for project in list(out):
        trees = [t for t in (_safe(str(w), data, user) for w in listed_worktrees(project)) if t is not None]
        parents = [q for q in (_safe(str(w), data, user) for w in whole_parents(project, trees)) if q is not None and not any(_inside(g, q) for g in guarded)]  # never a folder above a guarded one
        out += [f for f in [*trees, *parents] if f not in out]
    return out
