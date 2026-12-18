#!/usr/bin/env python3
"""Pre-commit check: staged Python files in the lint-clean folders must pass `ruff check` (C-59, step 3).

The store still has hundreds of lint errors, so only the folders listed in LINT_FOLDERS are linted. Each one reports
0 errors today, so a new violation there is refused and the rest of the repo is untouched. To grow the check, clean
one more folder in its own PR and add it to LINT_FOLDERS (the test `test_every_listed_folder_is_clean_under_the_real_ruff`
fails when a listed folder is not clean).

The rules are named here (RUFF_ARGS), not left to ruff's defaults: newer ruff releases widened the default rule set
(0.17 adds hundreds of style rules), so "the defaults" would change with whichever ruff a person has installed.
E4, E7, E9 and F are the long-standing default set. `--isolated` ignores any ruff settings file.

The staged text is linted (as the format check does), not the working copy. ruff is found as the format check finds it
(MARGIN_RUFF, then `uv run --project store ruff`, then PATH); when none is found the check skips with one line and exits 0.

    python3 scripts/precommit/lint_check.py
    MARGIN_RUFF=<path to ruff> python3 scripts/precommit/lint_check.py    # use this ruff (tests)

Exit 0 when clean or skipped, 1 with one `file:line: RULE message` line per hit.
"""

from __future__ import annotations

import importlib.util
import os
import re
import subprocess
import sys
from collections.abc import Callable
from pathlib import Path


def load_format_helpers() -> tuple[
    Callable[[str | None, str | None], list[str] | None], Callable[..., bytes | None]
]:
    """find_ruff and git_bytes from the format check next to this file (one copy; `python3 -I` has no script folder on its path)."""
    spec = importlib.util.spec_from_file_location(
        "format_check", Path(__file__).with_name("format_check.py")
    )
    if spec is None or spec.loader is None:
        raise ImportError("scripts/precommit/format_check.py is missing")
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module.find_ruff, module.git_bytes


find_ruff, git_bytes = load_format_helpers()

# The ONE list. Folders that report 0 errors with RUFF_ARGS today (a trailing slash; subfolders are included).
LINT_FOLDERS: tuple[str, ...] = (
    "store/src/chatstore/toolsources/",
    "store/src/chatstore/connectors/",
    "store/tests/helpers/",
    "store/tests/evals/",
)

RUFF_ARGS: tuple[str, ...] = (
    "check",
    "--isolated",
    "--no-cache",
    "--select",
    "E4,E7,E9,F",
)

HIT = re.compile(r"^(?P<file>.+?):(?P<line>\d+):\d+: (?P<rest>\S.*)$")


def in_scope(name: str) -> bool:
    return name.endswith(".py") and any(
        name.startswith(folder) for folder in LINT_FOLDERS
    )


def staged_names() -> list[str]:
    raw = (
        git_bytes(
            "diff", "--cached", "--name-only", "--no-renames", "--diff-filter=AM", "-z"
        )
        or b""
    )
    return [name for name in raw.decode().split("\0") if in_scope(name)]


def lint(ruff: list[str], name: str, content: bytes) -> list[str]:
    """One `file:line: RULE message` per hit ruff finds in `content` (the text of file `name`)."""
    done = subprocess.run(
        [
            *ruff,
            *RUFF_ARGS,
            "--output-format",
            "concise",
            "--stdin-filename",
            name,
            "-",
        ],
        input=content,
        capture_output=True,
    )
    if done.returncode == 0:
        return []
    hits = [
        m
        for m in map(HIT.match, done.stdout.decode(errors="replace").splitlines())
        if m
    ]
    if (
        not hits
    ):  # ruff failed without a parsable hit: say so rather than let the commit through
        return [
            f"{name}: ruff check failed: {done.stderr.decode(errors='replace').strip()[:200]}"
        ]
    return [f"{m['file']}:{m['line']}: {m['rest']}" for m in hits]


def main() -> int:
    names = staged_names()
    if not names:
        return 0
    ruff = find_ruff(os.environ.get("MARGIN_RUFF"), os.environ.get("PATH"))
    if ruff is None:
        print(
            "pre-commit: ruff is not installed, so the lint check of staged Python files is skipped (cd store && uv sync, or brew install ruff)",
            file=sys.stderr,
        )
        return 0
    found: list[str] = []
    for name in names:
        staged = git_bytes("show", f":{name}")
        if staged is not None:
            found.extend(lint(ruff, name, staged))
    for line in found:
        print(line, file=sys.stderr)
    return 1 if found else 0


if __name__ == "__main__":
    sys.exit(main())
