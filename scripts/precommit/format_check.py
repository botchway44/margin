#!/usr/bin/env python3
"""Pre-commit check: the staged store/*.py files must be ruff-formatted, without forcing a drive-by reformat.

Only `ruff format --check` runs (no lint: the store still has many lint errors). The repo has no ruff settings
file, so ruff's own defaults apply. Most existing store files are not formatted that way, so a staged file is
checked only when it is NEW, or when the version at HEAD was already formatted (then the commit must keep it so).
An old file that was unformatted at HEAD is left alone, so a one-line fix never drags in a whole-file reformat.

When ruff is not installed the check skips with one line and exits 0 (the same way a missing gitleaks does).

    python3 scripts/precommit/format_check.py
    MARGIN_RUFF=<path to ruff> python3 scripts/precommit/format_check.py    # use this ruff (tests)

Exit 0 when clean or skipped, 1 with one line per unformatted file.
"""

from __future__ import annotations

import os
import shutil
import subprocess
import sys

SCOPE_PREFIX = "store/"


def find_ruff(override: str | None, path: str | None) -> str | None:
    """The ruff to run: the MARGIN_RUFF override when set, else the first `ruff` on PATH, else None."""
    if override:
        return override
    return shutil.which("ruff", path=path)


def in_scope(name: str) -> bool:
    return name.startswith(SCOPE_PREFIX) and name.endswith(".py")


def git_bytes(*args: str) -> bytes | None:
    """The output of a git command, or None when it fails (for example a path that is not in HEAD)."""
    done = subprocess.run(["git", *args], capture_output=True)
    return done.stdout if done.returncode == 0 else None


def is_formatted(ruff: str, name: str, content: bytes) -> bool:
    """True when ruff would leave `content` (the text of file `name`) unchanged."""
    done = subprocess.run([ruff, "format", "--check", "--quiet", "--stdin-filename", name, "-"], input=content, capture_output=True)
    return done.returncode == 0


def staged_names() -> list[str]:
    raw = git_bytes("diff", "--cached", "--name-only", "--diff-filter=AM", "-z") or b""
    return [name for name in raw.decode().split("\0") if in_scope(name)]


def unformatted(ruff: str, names: list[str]) -> list[str]:
    """The staged files that must be reformatted: not formatted now, and new or formatted at HEAD."""
    bad: list[str] = []
    for name in names:
        staged = git_bytes("show", f":{name}")
        if staged is None or is_formatted(ruff, name, staged):
            continue
        old = git_bytes("show", f"HEAD:{name}")
        if old is None or is_formatted(ruff, name, old):
            bad.append(name)
    return bad


def main() -> int:
    names = staged_names()
    if not names:
        return 0
    ruff = find_ruff(os.environ.get("MARGIN_RUFF"), os.environ.get("PATH"))
    if ruff is None:
        print("pre-commit: ruff is not installed, so the format check of staged store/*.py files is skipped (brew install ruff)", file=sys.stderr)
        return 0
    bad = unformatted(ruff, names)
    for name in bad:
        print(f"{name}: not ruff-formatted; run: ruff format {name}", file=sys.stderr)
    return 1 if bad else 0


if __name__ == "__main__":
    sys.exit(main())
