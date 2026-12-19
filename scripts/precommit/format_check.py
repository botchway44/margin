#!/usr/bin/env python3
"""Pre-commit check: the staged store/*.py files must be ruff-formatted, without forcing a drive-by reformat.

Only `ruff format --check` runs (no lint: the store still has many lint errors). The repo has no ruff settings
file, so ruff's own defaults apply. Most existing store files are not formatted that way, so a staged file is
checked only when it is NEW, or when the version at HEAD was already formatted (then the commit must keep it so).
An old file that was unformatted at HEAD is left alone (a pure `git mv` rename too), so a one-line fix never drags in a whole-file reformat.

ruff is found in this order: the MARGIN_RUFF override, then `uv run --project store ruff` (the version pinned in
store/pyproject.toml and uv.lock, so everyone formats the same way), then a `ruff` on PATH. When none is found the check
skips with one line and exits 0 (the same way a missing gitleaks does).

    python3 scripts/precommit/format_check.py
    MARGIN_RUFF=<path to ruff> python3 scripts/precommit/format_check.py    # use this ruff (tests)

Exit 0 when clean or skipped, 1 with one line per unformatted file.
"""

from __future__ import annotations

import os
import shutil
import subprocess
import sys
from pathlib import Path

SCOPE_PREFIX = "store/"
STORE_DIR = Path(__file__).resolve().parents[2] / "store"
UV_RUFF = ("run", "--quiet", "--frozen", "--project", str(STORE_DIR), "ruff")


def uv_ruff(path: str | None) -> list[str] | None:
    """`uv run --project store ruff` (the ruff pinned in store/, run from where the caller is, so file names stay repo-relative), when uv is installed and can start it, else None."""
    uv = shutil.which("uv", path=path)
    if uv is None or not STORE_DIR.is_dir():
        return None
    command = [uv, *UV_RUFF]
    try:
        done = subprocess.run(
            [*command, "--version"], cwd=STORE_DIR, capture_output=True, text=True
        )
    except OSError:
        return None
    return command if done.returncode == 0 and done.stdout.startswith("ruff ") else None


def find_ruff(override: str | None, path: str | None) -> list[str] | None:
    """The command that runs ruff: the MARGIN_RUFF override, else `uv run --project store ruff`, else a `ruff` on PATH, else None."""
    if override:
        return [override]
    from_uv = uv_ruff(path)
    if from_uv is not None:
        return from_uv
    on_path = shutil.which("ruff", path=path)
    return [on_path] if on_path else None


def in_scope(name: str) -> bool:
    return name.startswith(SCOPE_PREFIX) and name.endswith(".py")


def git_bytes(*args: str) -> bytes | None:
    """The output of a git command, or None when it fails (for example a path that is not in HEAD)."""
    done = subprocess.run(["git", *args], capture_output=True)
    return done.stdout if done.returncode == 0 else None


def format_state(ruff: list[str], name: str, content: bytes) -> str:
    """ "ok" when ruff would leave `content` (the text of file `name`) unchanged, "syntax" when it does not parse, else "format"."""
    done = subprocess.run(
        [*ruff, "format", "--check", "--stdin-filename", name, "-"],
        input=content,
        capture_output=True,
    )
    if done.returncode == 0:
        return "ok"
    if done.returncode == 2 and b"Failed to parse" in done.stderr:
        return "syntax"
    return "format"


def staged_files() -> list[tuple[str, str]]:
    """(name, old name) of each staged in-scope file to check; a new file has no old name (""), a pure rename (content unchanged) is left out, a rename with an edit is checked like a modified file of its old name."""
    raw = (
        git_bytes("diff", "--cached", "--name-status", "-M", "--diff-filter=AMR", "-z")
        or b""
    ).decode()
    fields = raw.split("\0")
    found: list[tuple[str, str]] = []
    i = 0
    while i + 1 < len(fields):
        status = fields[i]
        if status.startswith("R") and i + 2 < len(fields):
            old, name = fields[i + 1], fields[i + 2]
            i += 3
            if status != "R100" and in_scope(name):
                found.append((name, old))
        else:
            name = fields[i + 1]
            i += 2
            if in_scope(name):
                found.append((name, name if status == "M" else ""))
    return found


def problems(ruff: list[str], files: list[tuple[str, str]]) -> list[str]:
    """One message per staged file that must be fixed: it does not parse, or it is not formatted and was new or formatted at HEAD (under its old name, for a rename)."""
    found: list[str] = []
    for name, old_name in files:
        staged = git_bytes("show", f":{name}")
        if staged is None:
            continue
        state = format_state(ruff, name, staged)
        if state == "syntax":
            found.append(f"{name}: syntax error (ruff cannot parse it); fix the file")
        elif state == "format":
            old = git_bytes("show", f"HEAD:{old_name}") if old_name else None
            if old is None or format_state(ruff, name, old) == "ok":
                found.append(f"{name}: not ruff-formatted; run: ruff format {name}")
    return found


def main() -> int:
    files = staged_files()
    if not files:
        return 0
    ruff = find_ruff(os.environ.get("MARGIN_RUFF"), os.environ.get("PATH"))
    if ruff is None:
        print(
            "pre-commit: ruff is not installed, so the format check of staged store/*.py files is skipped (cd store && uv sync, or brew install ruff)",
            file=sys.stderr,
        )
        return 0
    found = problems(ruff, files)
    for line in found:
        print(line, file=sys.stderr)
    return 1 if found else 0


if __name__ == "__main__":
    sys.exit(main())
