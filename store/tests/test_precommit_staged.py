"""C-59 step 1: the pre-commit check refuses a commit that adds the committer's own home folder."""

from __future__ import annotations

import subprocess
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
SCRIPT = ROOT / "scripts" / "precommit" / "staged_check.py"

sys.path.insert(0, str(SCRIPT.parent))
import staged_check  # noqa: E402

HOME = "/Users/someone-else"


def diff_adding(path: str, text: str) -> str:
    return f"diff --git a/{path} b/{path}\n--- a/{path}\n+++ b/{path}\n@@ -0,0 +1,2 @@\n+first line\n+{text}\n"


def test_an_added_line_with_the_home_folder_is_a_hit_with_its_line_number() -> None:
    assert staged_check.home_hits(
        diff_adding("docs/a.md", f"see {HOME}/work/x"), HOME
    ) == ["docs/a.md:2"]


def test_a_removed_line_or_a_context_line_is_not_a_hit() -> None:
    diff = f"diff --git a/a b/a\n--- a/a\n+++ b/a\n@@ -1,1 +1,0 @@\n-{HOME}/old\n"
    assert staged_check.home_hits(diff, HOME) == []


def test_a_longer_folder_name_that_only_starts_the_same_is_not_a_hit() -> None:
    assert staged_check.home_hits(diff_adding("a.md", f"{HOME}x/other"), HOME) == []


def test_another_persons_home_is_not_this_checks_business() -> None:
    assert staged_check.home_hits(diff_adding("a.md", "/Users/not-me/x"), HOME) == []


def test_a_tiny_home_value_never_matches_everything() -> None:
    assert staged_check.home_hits(diff_adding("a.md", "/x"), "/") == []


def test_added_lines_follow_the_hunk_numbers_of_each_file() -> None:
    diff = "diff --git a/one b/one\n+++ b/one\n@@ -0,0 +5,1 @@\n+a\ndiff --git a/two b/two\n+++ b/two\n@@ -0,0 +9,1 @@\n+b\n"
    assert staged_check.added_lines(diff) == [("one", 5, "a"), ("two", 9, "b")]


def test_an_added_line_that_starts_with_two_pluses_is_still_an_added_line() -> None:
    # the line "++ text" is "+++ text" in a diff: it must not be read as a file header
    assert staged_check.home_hits(diff_adding("a.md", f"+ {HOME}/x"), HOME) == [
        "a.md:2"
    ]
    assert staged_check.home_hits(diff_adding("a.md", f"++ {HOME}/x"), HOME) == [
        "a.md:2"
    ]


def run_in_repo(repo: Path, *args: str) -> subprocess.CompletedProcess[str]:
    return subprocess.run(
        [sys.executable, "-I", str(SCRIPT), *args],
        cwd=repo,
        capture_output=True,
        text=True,
    )


def test_the_script_on_a_real_staged_change(tmp_path: Path) -> None:
    def git(*a: str) -> subprocess.CompletedProcess[bytes]:
        return subprocess.run(
            ["git", *a], cwd=tmp_path, check=True, capture_output=True
        )

    git("init", "-q")
    (tmp_path / "note.md").write_text(f"look in {HOME}/project\n")
    git("add", "note.md")
    refused = run_in_repo(tmp_path, "--home", HOME)
    assert (
        refused.returncode == 1
        and "note.md:1" in refused.stderr
        and "project" not in refused.stderr
    )
    assert run_in_repo(tmp_path, "--home", "/Users/nobody-here").returncode == 0
