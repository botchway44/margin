"""C-59 step 3: the pre-commit lint check (ruff check) on staged files in the folders that are already lint-clean."""

from __future__ import annotations

import importlib.util
import os
import shutil
import subprocess
import sys
from pathlib import Path

import pytest

ROOT = Path(__file__).resolve().parents[2]
SCRIPT = ROOT / "scripts" / "precommit" / "lint_check.py"

INSIDE = "store/src/chatstore/toolsources/new_mod.py"
OUTSIDE = "store/src/chatstore/other_mod.py"

# A stand-in for ruff: a "lint hit" is a line holding the word DIRTY. It reads the file text on stdin and prints
# one line in ruff's concise format, like the real call (`--stdin-filename NAME -`).
FAKE_RUFF = (
    "#!{python}\n"
    "import sys\n"
    "name = sys.argv[sys.argv.index('--stdin-filename') + 1]\n"
    "for number, line in enumerate(sys.stdin.read().splitlines(), 1):\n"
    "    if 'DIRTY' in line:\n"
    "        print(f'{{name}}:{{number}}:1: F401 [*] fake hit')\n"
    "        sys.exit(1)\n"
)

CLEAN = "x = 1\n"
DIRTY = "import os  # DIRTY\n"


def load_script():
    spec = importlib.util.spec_from_file_location("lint_check", SCRIPT)
    assert spec is not None and spec.loader is not None
    module = importlib.util.module_from_spec(spec)
    sys.path.insert(0, str(SCRIPT.parent))
    try:
        spec.loader.exec_module(module)
    finally:
        sys.path.pop(0)
    return module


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


def test_a_lint_hit_in_a_clean_folder_is_refused_and_named(tmp_path: Path) -> None:
    repo = make(tmp_path)
    repo.write(INSIDE, "a = 1\n" + DIRTY)
    done = repo.run(str(repo.fake))
    assert done.returncode == 1
    assert f"{INSIDE}:2: F401" in done.stderr


def test_the_same_hit_outside_the_clean_folders_passes(tmp_path: Path) -> None:
    repo = make(tmp_path)
    repo.write(OUTSIDE, DIRTY)
    assert repo.run(str(repo.fake)).returncode == 0


def test_a_clean_file_in_the_folder_passes(tmp_path: Path) -> None:
    repo = make(tmp_path)
    repo.write(INSIDE, CLEAN)
    assert repo.run(str(repo.fake)).returncode == 0


def test_the_check_reads_the_staged_text_not_the_working_copy(tmp_path: Path) -> None:
    repo = make(tmp_path)
    repo.write(INSIDE, CLEAN)
    (repo.path / INSIDE).write_text(DIRTY)  # changed after staging, not staged
    assert repo.run(str(repo.fake)).returncode == 0


def test_a_file_that_is_not_python_is_ignored(tmp_path: Path) -> None:
    repo = make(tmp_path)
    repo.write("store/src/chatstore/toolsources/notes.md", DIRTY)
    assert repo.run(str(repo.fake)).returncode == 0


def test_ruff_missing_skips_with_one_line_and_never_fails(tmp_path: Path) -> None:
    repo = make(tmp_path)
    repo.write(INSIDE, DIRTY)
    done = repo.run(None, path=git_only_path(tmp_path))
    assert done.returncode == 0
    assert (
        len(done.stderr.strip().splitlines()) == 1
        and "ruff is not installed" in done.stderr
    )


def test_nothing_staged_in_the_folders_stays_silent_even_without_ruff(
    tmp_path: Path,
) -> None:
    repo = make(tmp_path)
    repo.write(OUTSIDE, DIRTY)
    done = repo.run(None, path=git_only_path(tmp_path))
    assert done.returncode == 0 and done.stderr == ""


def test_the_folder_list_names_real_folders_with_a_trailing_slash() -> None:
    folders = load_script().LINT_FOLDERS
    assert folders
    for folder in folders:
        assert folder.endswith("/") and (ROOT / folder).is_dir(), folder


def test_the_real_ruff_refuses_a_real_hit_in_the_folder(tmp_path: Path) -> None:
    ruff = shutil.which("ruff")
    if ruff is None:
        pytest.skip("ruff is not installed")
    repo = make(tmp_path)
    repo.write(INSIDE, "import os\n")
    done = repo.run(ruff)
    assert done.returncode == 1 and f"{INSIDE}:1: F401" in done.stderr
    repo.write(INSIDE, "x = 1\n")
    assert repo.run(ruff).returncode == 0


def test_every_listed_folder_is_clean_under_the_real_ruff() -> None:
    """Keeps the list honest: a folder that gains a lint error must leave the list, or be fixed."""
    ruff = shutil.which("ruff")
    if ruff is None:
        pytest.skip("ruff is not installed")
    module = load_script()
    for folder in module.LINT_FOLDERS:
        done = subprocess.run(
            [ruff, *module.RUFF_ARGS, "--output-format", "concise", str(ROOT / folder)],
            capture_output=True,
            text=True,
        )
        assert done.returncode == 0, f"{folder} is not lint-clean:\n{done.stdout}"
