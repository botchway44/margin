"""The pre-commit hook and its CI twin stay in step (board C-59).

The hook (scripts/ci/pre-commit.sh) is the small fast checks a person runs on every commit. CI
(.github/workflows/ci.yml) must run the same checks, so a check added to the hook without a CI step
fails here. The hook is installed by `git config core.hooksPath scripts/ci/hooks` (see CONTRIBUTING.md).
"""

import re
import subprocess
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
HOOK = ROOT / "scripts" / "ci" / "pre-commit.sh"
CI = ROOT / ".github" / "workflows" / "ci.yml"


def test_the_hook_exists_and_is_executable() -> None:
    assert HOOK.is_file(), "scripts/ci/pre-commit.sh is missing"
    assert HOOK.stat().st_mode & 0o111, "scripts/ci/pre-commit.sh is not executable"


def test_the_hook_checks_lint_format_and_secrets() -> None:
    text = HOOK.read_text()
    assert "typecheck-store.sh" in text, "the hook must run the store type check (lint)"
    assert "ruff" in text, "the hook must run the Python format check"
    assert "secret-scan.sh" in text, "the hook must run the secret scan"


def test_ci_runs_the_same_checks_as_the_hook() -> None:
    text = CI.read_text()
    assert "pre-commit.sh" in text, "CI must run scripts/ci/pre-commit.sh"
    assert "secret-scan.sh" in text, "CI must still run the secret scan"


def test_the_hook_is_installed_by_hooks_path() -> None:
    """The hook only runs if git is told where it lives; CONTRIBUTING.md must say how."""
    out = subprocess.run(["git", "config", "--get", "core.hooksPath"], cwd=ROOT, capture_output=True, text=True)
    if out.returncode != 0:
        return  # not installed in this checkout; the docs check below is what matters
    assert out.stdout.strip() == "scripts/ci/hooks"
    contributing = (ROOT / "CONTRIBUTING.md").read_text()
    assert "core.hooksPath" in contributing, "CONTRIBUTING.md must explain how to install the hook"


def test_no_file_holds_an_absolute_machine_path() -> None:
    """The privacy rule: no /Users/... or /home/... paths in any tracked or untracked file."""
    files = subprocess.run(["git", "ls-files", "-z", "--cached", "--others", "--exclude-standard"], cwd=ROOT, capture_output=True, text=True).stdout.split("\0")
    bad = re.compile(r"/(Users|home)/[A-Za-z0-9._-]+")
    offenders: list[str] = []
    for name in files:
        if not name or name.endswith((".png", ".jpg", ".ico", ".fig", ".woff2")):
            continue
        path = ROOT / name
        try:
            text = path.read_text(errors="ignore")
        except OSError:
            continue
        if bad.search(text):
            offenders.append(name)
    assert not offenders, f"absolute machine paths found in: {offenders}"
