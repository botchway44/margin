"""The git worktrees of a project folder, for the llama-server profile (C-285; `llama_projects.py` uses this, outside the sandbox).

An agent works in sibling worktrees of the project (`<parent>/<task>`). Git lists them, so they are writable by default, without being named one by one.
Nothing in the repository can run a command here: git gets a clean environment, `core.fsmonitor` and `core.hooksPath` are switched off on the command line,
the list is read with `worktree list --porcelain` (no hook runs for it), and a failure of any kind just means no worktrees. A listed folder counts only if
its own `.git` file points back into this repository's `.git/worktrees/`, so a repository cannot name some other folder of the disk.
"""

from __future__ import annotations

import os
import subprocess
from pathlib import Path

MAX_WORKTREES = 400
MAX_PARENTS = 8
_SKIP = {".DS_Store"}


def _clean_env() -> dict[str, str]:
    return {k: os.environ[k] for k in ("PATH", "HOME") if k in os.environ}


def common_git_dir(folder: Path) -> Path | None:
    """The real `.git` folder of the repository `folder` belongs to (a worktree's `.git` file leads to it), or None when `folder` is not a repository."""
    git = folder / ".git"
    try:
        if git.is_dir():
            return Path(os.path.realpath(git))
        if git.is_file():
            line = git.read_text(encoding="utf-8", errors="replace").strip()
            if line.startswith("gitdir:"):
                target = Path(os.path.realpath(folder / line[7:].strip()))
                if target.parent.name == "worktrees":
                    return target.parent.parent
    except OSError:
        return None
    return None


def _points_back(worktree: Path, common: Path) -> bool:
    return common_git_dir(worktree) == common


def _run(cmd: list[str], env: dict[str, str]) -> subprocess.CompletedProcess[str]:
    return subprocess.run(cmd, capture_output=True, text=True, timeout=5, env=env, stdin=subprocess.DEVNULL, check=False)


def listed_worktrees(project: Path) -> list[Path]:
    """The other worktrees of `project` that exist and point back to its repository (real paths, at most MAX_WORKTREES). Never raises."""
    common = common_git_dir(project)
    if common is None:
        return []
    try:
        done = _run(["git", "-c", "core.fsmonitor=", "-c", "core.hooksPath=/dev/null", "-C", str(project), "worktree", "list", "--porcelain"], _clean_env())
    except (OSError, subprocess.SubprocessError, ValueError):
        return []
    if done.returncode != 0:
        return []
    out: list[Path] = []
    for line in done.stdout.splitlines():
        if not line.startswith("worktree /"):
            continue
        path = Path(os.path.realpath(line[9:]))
        if path.is_dir() and path != Path(os.path.realpath(project)) and path not in out and _points_back(path, common):
            out.append(path)
        if len(out) >= MAX_WORKTREES:
            break
    return out


def whole_parents(project: Path, worktrees: list[Path]) -> list[Path]:
    """Each folder (at most MAX_PARENTS) that holds nothing but worktrees of the repository, so one made there later needs no restart. Never `project` or a folder above it."""
    wanted = set(worktrees)
    out: list[Path] = []
    for parent in dict.fromkeys(w.parent for w in worktrees):
        if parent == project or parent in project.parents or len(out) >= MAX_PARENTS:
            continue
        try:
            names = [e for e in os.scandir(parent) if e.name not in _SKIP]
            if names and all(e.is_dir(follow_symlinks=False) and Path(os.path.realpath(e.path)) in wanted for e in names):
                out.append(parent)
        except OSError:
            continue
    return out
