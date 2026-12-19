"""Did a headless command create a nested git repository or a submodule link? (plan-cli-shell-tool S2, review blocker B2)

The owner's own `git status` / `git diff` at the top of a repository descends into a submodule and runs the configuration of the repository inside it (`core.fsmonitor`, a hook): code a
model chose, running outside every fence. Three things make that possible and the profile refuses the first (`fence_headless_rules.git_rules`: no write to any nested `.git` or
`.gitmodules` under a working folder). The other two, a gitlink entry in the index (mode 160000, written by `git update-index --cacheinfo`) and a nested `.git` that already existed
or came in some way the profile missed, are DETECTED here after every command: the store compares the folder before and after, and a command that introduced one is reported
(`nested: true` in the done line) and its folder is poisoned like a survivor (the CLI stops the run).

The store runs git itself only with every configuration that could run code turned off, and only on `ls-files`, which reads the index and refreshes nothing.
"""

from __future__ import annotations

import os
import subprocess
from dataclasses import dataclass
from pathlib import Path

SKIP = {"node_modules"}
NODE_MODULES_LEVELS = 3  # `node_modules/@scope/pkg/.git`: the folder `pkg` is the third level
MAX_ENTRIES = 300_000  # a walk this big stops (and counts as "unknown", so the folder is flagged)
SAFE_GIT = ("-c", "core.fsmonitor=false", "-c", "core.hooksPath=/dev/null", "-c", "submodule.recurse=false", "-c", "core.untrackedCache=false", "--no-optional-locks")


@dataclass(frozen=True)
class Nested:
    """What a folder holds that can make the owner's git run someone else's code."""

    repos: frozenset[str]  # relative paths of every `.git` below the top one (a folder, a file or a link)
    gitlinks: frozenset[str]  # paths the index records as submodules (mode 160000)
    complete: bool = True


def _walk(top: Path) -> tuple[frozenset[str], bool]:
    """Every `.git` below `top`'s own. Inside `node_modules` only the first levels are looked at (a package's own `.git` is at `node_modules/<pkg>/.git` or `node_modules/@scope/<pkg>/.git`):
    a whole dependency tree is not walked, but a repository tucked into a package folder is still found."""
    found: set[str] = set()
    seen = 0
    stack: list[tuple[Path, int]] = [(top, 0)]  # (folder, how many levels inside node_modules it is; 0 outside)
    while stack:
        here, depth = stack.pop()
        try:
            entries = list(os.scandir(here))
        except OSError:
            continue
        for entry in entries:
            seen += 1
            if seen > MAX_ENTRIES:
                return frozenset(found), False
            if entry.name == ".git" and here != top:
                found.add(os.path.relpath(entry.path, top))
            elif entry.name == ".git" or not entry.is_dir(follow_symlinks=False):
                continue
            elif entry.name in SKIP:
                stack.append((Path(entry.path), 1))
            elif depth == 0:
                stack.append((Path(entry.path), 0))
            elif depth < NODE_MODULES_LEVELS:
                stack.append((Path(entry.path), depth + 1))
    return frozenset(found), True


def _gitlinks(top: Path) -> frozenset[str]:
    git = top / ".git"
    if not git.is_dir() or git.is_symlink():
        return frozenset()
    env = {"PATH": os.environ.get("PATH", "/usr/bin:/bin"), "GIT_CONFIG_NOSYSTEM": "1", "GIT_CONFIG_GLOBAL": "/dev/null", "GIT_TERMINAL_PROMPT": "0"}
    try:
        done = subprocess.run(["git", *SAFE_GIT, "-C", str(top), "ls-files", "-s", "-z"], capture_output=True, env=env, timeout=30, check=False)
    except (OSError, subprocess.SubprocessError):
        return frozenset()
    links: set[str] = set()
    for record in done.stdout.split(b"\0"):
        meta, _, name = record.partition(b"\t")
        if meta.startswith(b"160000 "):
            links.add(name.decode("utf-8", "replace"))
    return frozenset(links)


def snapshot(top: Path) -> Nested:
    repos, complete = _walk(top)
    return Nested(repos, _gitlinks(top), complete)


def introduced(before: Nested, after: Nested) -> bool:
    """True when the command added a nested `.git` or a gitlink (or the folder is too big to tell, which fails closed)."""
    return bool((after.repos - before.repos) or (after.gitlinks - before.gitlinks) or (not after.complete and before.complete))
