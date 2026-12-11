#!/usr/bin/env python3
"""Pre-commit check on the lines a commit ADDS: the committer's own home folder must not be written into the repo.

The rule (AGENTS.md): never write an absolute machine path into code, comments, commits, PR text or docs. The hook
learns the folder at run time from the committer's own home, so no name is stored in the repo. CI cannot run this
check (it does not know whose home to look for); CI's gitleaks job and review cover the rest.

    python3 scripts/precommit/staged_check.py            # the staged changes
    python3 scripts/precommit/staged_check.py --home <folder>   # look for another home (tests)

Exit 0 when clean, 1 with one line per hit (file:line, the text is not echoed back).
"""

from __future__ import annotations

import argparse
import re
import subprocess
import sys
from pathlib import Path

HUNK = re.compile(r"^@@ -\d+(?:,\d+)? \+(\d+)(?:,\d+)? @@")


def added_lines(diff: str) -> list[tuple[str, int, str]]:
    """(file, line number, text) for every added line of a `git diff -U0` output."""
    found: list[tuple[str, int, str]] = []
    path, line, in_hunk = "", 0, False
    for raw in diff.splitlines():
        if raw.startswith("diff --git "):
            in_hunk = False
        elif (hunk := HUNK.match(raw)) is not None:
            line, in_hunk = int(hunk.group(1)), True
        # inside a hunk every "+" line is added text, even one that reads "+++ ..."
        elif in_hunk and raw.startswith("+"):
            found.append((path, line, raw[1:]))
            line += 1
        elif not in_hunk and raw.startswith("+++ "):
            path = raw[6:] if raw.startswith("+++ b/") else ""
    return found


def home_hits(diff: str, home: str) -> list[str]:
    """One 'file:line' per added line that holds `home` as a whole folder (not a longer name that merely starts with it)."""
    folder = home.rstrip("/")
    if len(folder) < 4:
        return []
    pattern = re.compile(re.escape(folder) + r"(?![A-Za-z0-9_.-])")
    return [
        f"{path}:{number}"
        for path, number, text in added_lines(diff)
        if pattern.search(text)
    ]


def main() -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument("--home", default=str(Path.home()))
    args = parser.parse_args()
    diff = subprocess.run(
        ["git", "diff", "--cached", "-U0", "--no-color", "--no-ext-diff"],
        capture_output=True,
        text=True,
        check=True,
    ).stdout
    hits = home_hits(diff, args.home)
    for hit in hits:
        print(
            f"{hit}: your own home folder is written here; use a relative path or a placeholder",
            file=sys.stderr,
        )
    return 1 if hits else 0


if __name__ == "__main__":
    sys.exit(main())
