"""C-59 step 2: the pre-commit format check on staged store/*.py files (new or already-formatted files only)."""

from __future__ import annotations

import importlib.util
import os
import shutil
import subprocess
import sys
from pathlib import Path

import pytest
from repo_paths import REPO

ROOT = REPO
SCRIPT = ROOT / "scripts" / "precommit" / "format_check.py"

# A stand-in for ruff: "formatted" means the text has no line holding the word UGLY. It reads stdin like the real call.
# A text holding SYNTAX does not "parse": it fails the way real ruff does (exit 2, "Failed to parse" on stderr).
FAKE_RUFF = (
    "#!{python}\n"
    "import sys\n"
    "text = sys.stdin.read()\n"
    "if 'SYNTAX' in text:\n"
    "    print('error: Failed to parse fake.py:1:1: Expected an identifier', file=sys.stderr)\n"
    "    sys.exit(2)\n"
    "sys.exit(1 if 'UGLY' in text else 0)\n"
)

# A stand-in for `uv`: `uv run --quiet --frozen ruff ARGS` runs the fake ruff next to it with ARGS, and writes the
# value of its --project option to uv-project. UV_FAIL=1 makes it fail like a uv that cannot run ruff.
FAKE_UV = (
    "#!{python}\n"
    "import os, sys\n"
    "if os.environ.get('UV_FAIL'):\n"
    "    sys.exit(1)\n"
    "args = sys.argv[1:]\n"
    "open(os.path.join(os.path.dirname(sys.argv[0]), 'uv-project'), 'w').write(args[args.index('--project') + 1])\n"
    "if '--version' in args:\n"
    "    print('ruff 0.0.0 (fake)')\n"
    "    sys.exit(0)\n"
    "i = args.index('ruff')\n"
    "os.execv({fake!r}, [{fake!r}] + args[i + 1:])\n"
)

# A ruff on PATH that accepts everything, so a refusal proves the uv one ran instead.
LAX_RUFF = "#!{python}\nimport sys\nsys.exit(0)\n"

GOOD = "x = 1\n"
BAD = "x = 1 # UGLY\n"
BROKEN = "def ( # SYNTAX\n"


class Repo:
    def __init__(self, path: Path) -> None:
        self.path = path
        self.fake = path.parent / "fake-ruff"
        self.fake.write_text(FAKE_RUFF.format(python=sys.executable))
        self.fake.chmod(0o755)
        self.git("init", "-q")
        self.git("config", "user.email", "t@example.com")
        self.git("config", "user.name", "t")

    def tools(self, tmp: Path, *, uv: bool, path_ruff: bool) -> str:
        """A PATH folder holding git, and a fake uv and/or a lax fake ruff; returns the folder."""
        folder = tmp / "tools"
        folder.mkdir()
        (folder / "git").symlink_to(shutil.which("git") or "git")
        if uv:
            (folder / "uv").write_text(
                FAKE_UV.format(python=sys.executable, fake=str(self.fake))
            )
            (folder / "uv").chmod(0o755)
        if path_ruff:
            (folder / "ruff").write_text(LAX_RUFF.format(python=sys.executable))
            (folder / "ruff").chmod(0o755)
        return str(folder)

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
        self, ruff: str | None, path: str | None = None, **more: str
    ) -> subprocess.CompletedProcess[str]:
        env = {k: v for k, v in os.environ.items() if k != "MARGIN_RUFF"}
        env.update(more)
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


def test_a_renamed_bad_file_is_still_checked(tmp_path: Path) -> None:
    repo = make(tmp_path)
    repo.write("store/src/before.py", GOOD * 20)
    repo.commit()
    repo.git("mv", "store/src/before.py", "store/src/after.py")
    (repo.path / "store/src/after.py").write_text(GOOD * 20 + BAD)
    repo.git("add", "store/src/after.py")
    done = repo.run(str(repo.fake))
    assert done.returncode == 1 and "store/src/after.py" in done.stderr


def test_a_pure_rename_of_an_unformatted_file_passes(tmp_path: Path) -> None:
    repo = make(tmp_path)
    repo.write("store/src/before.py", BAD * 20)
    repo.commit()
    repo.git("mv", "store/src/before.py", "store/src/after.py")
    assert repo.run(str(repo.fake)).returncode == 0


def test_a_rename_with_an_unformatted_edit_of_a_formatted_file_is_refused(
    tmp_path: Path,
) -> None:
    repo = make(tmp_path)
    repo.write("store/src/before.py", GOOD * 20)
    repo.commit()
    repo.git("mv", "store/src/before.py", "store/src/after.py")
    repo.write("store/src/after.py", GOOD * 20 + BAD)
    done = repo.run(str(repo.fake))
    assert done.returncode == 1 and "store/src/after.py" in done.stderr


def test_a_rename_with_an_edit_of_an_old_unformatted_file_is_checked_like_a_modified_file(
    tmp_path: Path,
) -> None:
    repo = make(tmp_path)
    repo.write("store/src/before.py", BAD * 20)
    repo.commit()
    repo.git("mv", "store/src/before.py", "store/src/after.py")
    repo.write("store/src/after.py", BAD * 20 + "y = 2\n")
    assert repo.run(str(repo.fake)).returncode == 0


def test_a_new_unformatted_file_beside_a_pure_rename_is_still_refused(
    tmp_path: Path,
) -> None:
    repo = make(tmp_path)
    repo.write("store/src/before.py", BAD * 20)
    repo.commit()
    repo.git("mv", "store/src/before.py", "store/src/after.py")
    repo.write("store/src/fresh.py", BAD)
    done = repo.run(str(repo.fake))
    assert done.returncode == 1
    assert "store/src/fresh.py" in done.stderr
    assert "after.py" not in done.stderr


def test_a_file_that_does_not_parse_says_syntax_error_not_unformatted(
    tmp_path: Path,
) -> None:
    repo = make(tmp_path)
    repo.write("store/src/new_mod.py", BROKEN)
    done = repo.run(str(repo.fake))
    assert done.returncode == 1
    assert "store/src/new_mod.py: syntax error" in done.stderr
    assert "not ruff-formatted" not in done.stderr


def test_ruff_is_found_through_uv_before_the_one_on_path(tmp_path: Path) -> None:
    repo = make(tmp_path)
    repo.write("store/src/new_mod.py", BAD)
    folder = repo.tools(tmp_path, uv=True, path_ruff=True)
    done = repo.run(None, path=folder)
    assert done.returncode == 1 and "store/src/new_mod.py" in done.stderr
    assert Path(folder, "uv-project").read_text() == str(ROOT / "store")


def test_a_uv_that_cannot_run_ruff_falls_back_to_the_one_on_path(
    tmp_path: Path,
) -> None:
    repo = make(tmp_path)
    repo.write("store/src/new_mod.py", BAD)
    folder = repo.tools(tmp_path, uv=True, path_ruff=True)
    done = repo.run(None, path=folder, UV_FAIL="1")
    assert done.returncode == 0 and done.stderr == ""  # the lax ruff on PATH ran


def test_the_margin_ruff_override_beats_uv(tmp_path: Path) -> None:
    repo = make(tmp_path)
    repo.write("store/src/new_mod.py", BAD)
    lax = tmp_path / "lax-ruff"
    lax.write_text(LAX_RUFF.format(python=sys.executable))
    lax.chmod(0o755)
    folder = repo.tools(tmp_path, uv=True, path_ruff=False)
    assert repo.run(str(lax), path=folder).returncode == 0


def test_the_pinned_ruff_through_real_uv_formats_a_file(tmp_path: Path) -> None:
    if shutil.which("uv") is None:
        pytest.skip("uv is not installed")
    repo = make(tmp_path)
    repo.write("store/src/new_mod.py", "x   =   1\n")
    done = repo.run(None)
    assert (
        done.returncode == 1
        and "store/src/new_mod.py: not ruff-formatted" in done.stderr
    )
    repo.write("store/src/new_mod.py", "def (:\n")
    assert "store/src/new_mod.py: syntax error" in repo.run(None).stderr
    repo.write("store/src/new_mod.py", GOOD)
    assert repo.run(None).returncode == 0


def test_the_precommit_scripts_and_their_tests_are_ruff_formatted() -> None:
    """The check must pass its own rule (the review of C-59 found format_check.py itself unformatted)."""
    spec = importlib.util.spec_from_file_location("format_check", SCRIPT)
    assert spec is not None and spec.loader is not None
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    ruff = module.find_ruff(None, None)
    if ruff is None:
        pytest.skip("neither uv nor ruff is installed")
    files = [
        ROOT / "scripts" / "precommit" / "format_check.py",
        ROOT / "scripts" / "precommit" / "lint_check.py",
        ROOT / "scripts" / "precommit" / "staged_check.py",
        *sorted((ROOT / "store" / "tests" / "repo").glob("test_precommit_*.py")),
    ]
    assert len(files) >= 6
    done = subprocess.run(
        [*ruff, "format", "--check", *map(str, files)], capture_output=True, text=True
    )
    assert done.returncode == 0, done.stderr + done.stdout
