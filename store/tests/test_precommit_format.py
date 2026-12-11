"""C-59 step 2: the pre-commit format check on staged store/*.py files (new or already-formatted files only)."""

from __future__ import annotations

import os
import shutil
import subprocess
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
SCRIPT = ROOT / "scripts" / "precommit" / "format_check.py"

# A stand-in for ruff: "formatted" means the text has no line holding the word UGLY. It reads stdin like the real call.
FAKE_RUFF = "#!{python}\nimport sys\nsys.exit(1 if 'UGLY' in sys.stdin.read() else 0)\n"

GOOD = "x = 1\n"
BAD = "x = 1 # UGLY\n"


class Repo:
    def __init__(self, path: Path) -> None:
        self.path = path
        self.fake = path.parent / "fake-ruff"
        self.fake.write_text(FAKE_RUFF.format(python=sys.executable))
        self.fake.chmod(0o755)
        self.git("init", "-q")
        self.git("config", "user.email", "t@example.com")
        self.git("config", "user.name", "t")

    def git(self, *args: str) -> None:
        subprocess.run(["git", *args], cwd=self.path, check=True, capture_output=True)

    def write(self, name: str, text: str) -> None:
        target = self.path / name
        target.parent.mkdir(parents=True, exist_ok=True)
        target.write_text(text)
        self.git("add", name)

    def commit(self) -> None:
        self.git("commit", "-q", "-m", "base", "--no-verify")

    def run(
        self, ruff: str | None, path: str | None = None
    ) -> subprocess.CompletedProcess[str]:
        env = {k: v for k, v in os.environ.items() if k != "MARGIN_RUFF"}
        if ruff is not None:
            env["MARGIN_RUFF"] = ruff
        if path is not None:
            env["PATH"] = path
        return subprocess.run(
            [sys.executable, "-I", str(SCRIPT)],
            cwd=self.path,
            env=env,
            capture_output=True,
            text=True,
        )


def git_only_path(tmp_path: Path) -> str:
    """A PATH that finds git but no ruff."""
    folder = tmp_path / "git-only"
    folder.mkdir()
    (folder / "git").symlink_to(shutil.which("git") or "git")
    return str(folder)


def make(tmp_path: Path) -> Repo:
    repo = tmp_path / "repo"
    repo.mkdir()
    return Repo(repo)


def test_a_badly_formatted_new_file_is_refused(tmp_path: Path) -> None:
    repo = make(tmp_path)
    repo.write("store/src/new_mod.py", BAD)
    done = repo.run(str(repo.fake))
    assert done.returncode == 1 and "store/src/new_mod.py" in done.stderr


def test_a_well_formatted_new_file_passes(tmp_path: Path) -> None:
    repo = make(tmp_path)
    repo.write("store/src/new_mod.py", GOOD)
    assert repo.run(str(repo.fake)).returncode == 0


def test_an_old_unformatted_file_edited_by_one_line_is_not_blocked(
    tmp_path: Path,
) -> None:
    repo = make(tmp_path)
    repo.write("store/src/old.py", BAD)
    repo.commit()
    repo.write("store/src/old.py", BAD + "y = 2\n")
    assert repo.run(str(repo.fake)).returncode == 0


def test_a_file_that_was_formatted_at_head_must_stay_formatted(tmp_path: Path) -> None:
    repo = make(tmp_path)
    repo.write("store/src/clean.py", GOOD)
    repo.commit()
    repo.write("store/src/clean.py", GOOD + BAD)
    done = repo.run(str(repo.fake))
    assert done.returncode == 1 and "store/src/clean.py" in done.stderr


def test_the_check_reads_the_staged_text_not_the_working_copy(tmp_path: Path) -> None:
    repo = make(tmp_path)
    repo.write("store/src/new_mod.py", GOOD)
    (repo.path / "store/src/new_mod.py").write_text(
        BAD
    )  # changed after staging, not staged
    assert repo.run(str(repo.fake)).returncode == 0


def test_files_outside_the_store_or_not_python_are_ignored(tmp_path: Path) -> None:
    repo = make(tmp_path)
    repo.write("desktop/tool.py", BAD)
    repo.write("store/notes.md", BAD)
    assert repo.run(str(repo.fake)).returncode == 0


def test_ruff_missing_skips_with_one_line_and_never_fails(tmp_path: Path) -> None:
    repo = make(tmp_path)
    repo.write("store/src/new_mod.py", BAD)
    done = repo.run(None, path=git_only_path(tmp_path))
    assert done.returncode == 0
    assert (
        len(done.stderr.strip().splitlines()) == 1
        and "ruff is not installed" in done.stderr
    )


def test_nothing_staged_in_the_store_stays_silent_even_without_ruff(
    tmp_path: Path,
) -> None:
    repo = make(tmp_path)
    repo.write("README.md", "hi\n")
    done = repo.run(None, path=git_only_path(tmp_path))
    assert done.returncode == 0 and done.stderr == ""
