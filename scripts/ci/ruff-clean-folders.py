#!/usr/bin/env python3
"""CI check: every Python file in the lint-clean folders must pass `ruff check` (C-287).

The pre-commit hook (scripts/precommit/lint_check.py) only sees staged files, so a commit made with the hook skipped
(or a merge) could bring a violation in. This runs the same check over the whole folders on every PR. The folder list
and the rule set are imported from lint_check.py (LINT_FOLDERS, RUFF_ARGS), never copied, so the two cannot drift.

ruff is the version pinned in store/pyproject.toml, run as `uv run --project store ruff` (or MARGIN_RUFF=<path>).
Unlike the hook, a missing ruff is an error here: a check that silently skips would never go red.

    python3 scripts/ci/ruff-clean-folders.py

Exit 0 when clean, 1 with ruff's own report (or when ruff cannot be found or run).
"""

from __future__ import annotations

import importlib.util
import os
import subprocess
import sys
from pathlib import Path
from types import ModuleType

ROOT = Path(__file__).resolve().parents[2]


def load_lint_check() -> ModuleType:
    spec = importlib.util.spec_from_file_location(
        "lint_check", ROOT / "scripts" / "precommit" / "lint_check.py"
    )
    if spec is None or spec.loader is None:
        raise ImportError("scripts/precommit/lint_check.py is missing")
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


def main() -> int:
    lint_check = load_lint_check()
    ruff = lint_check.find_ruff(os.environ.get("MARGIN_RUFF"), os.environ.get("PATH"))
    if ruff is None:
        print("ruff not found (need uv, or MARGIN_RUFF=<path to ruff>)", file=sys.stderr)
        return 1
    folders = [str(ROOT / folder) for folder in lint_check.LINT_FOLDERS]
    missing = [folder for folder in folders if not Path(folder).is_dir()]
    if missing:
        print(f"lint folder missing: {missing[0]}", file=sys.stderr)
        return 1
    done = subprocess.run(
        [*ruff, *lint_check.RUFF_ARGS, *folders], cwd=ROOT
    )
    return 0 if done.returncode == 0 else 1


if __name__ == "__main__":
    sys.exit(main())
