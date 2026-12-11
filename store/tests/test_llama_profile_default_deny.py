"""The llama-server profile denies writes EVERYWHERE and allows back only the home folder, the temp folders and the devices (Opus review of #499).

A list of folders to refuse leaves every folder not on the list writable: a `.pth` file in the python.org site-packages ran in the next unwrapped python3,
and the folders `run.sh` finds `uv`, `node` and `git` in were open. Real sandbox-exec, each refusal next to a positive control that the same write works
without the sandbox (or in a place the profile allows).
"""

from __future__ import annotations

import glob
import os
import shutil
import subprocess
import uuid
from collections.abc import Iterator
from pathlib import Path

import pytest

from chatstore.llama_profile import llama_profile

SANDBOX_EXEC = "/usr/bin/sandbox-exec"
pytestmark = pytest.mark.skipif(not os.path.exists(SANDBOX_EXEC), reason="sandbox-exec is not on this machine")
PROBE = f"zz-margin-probe-{uuid.uuid4().hex[:8]}"


def sandboxed(text: str, command: str, cwd: Path | None = None) -> int:
    return subprocess.run([SANDBOX_EXEC, "-p", text, "/bin/sh", "-c", command], capture_output=True, check=False, cwd=cwd).returncode


def plain(command: str) -> int:
    return subprocess.run(["/bin/sh", "-c", command], capture_output=True, check=False).returncode


def profile(data: Path, home: Path, code: list[Path] | None = None) -> str:
    return llama_profile(data_dir=data, aliases=[], code_dirs=code or [], home=home)


@pytest.fixture
def world(tmp_path: Path) -> Iterator[tuple[Path, Path, Path]]:
    root = tmp_path.resolve()
    home, data = root / "home", root / "home" / ".margin"
    (data / "workspaces" / "w" / "chats" / "c" / "work").mkdir(parents=True)
    yield root, home, data


def test_the_profile_denies_every_write_first_and_allows_back_only_home_temp_and_devices(world: tuple[Path, Path, Path]) -> None:
    _root, home, data = world
    rules = [ln for ln in profile(data, home).splitlines() if ln.strip()]
    assert rules[:3] == ["(version 1)", "(allow default)", "(deny file-write*)"]
    allows = [ln for ln in rules if ln.startswith("(allow file-write* (subpath")]
    for folder in (str(home), "/private/tmp", "/private/var/folders", "/private/var/tmp", "/dev", "/Volumes"):
        assert f'(allow file-write* (subpath "{folder}"))' in allows, folder
    assert rules.index(f'(allow file-write* (subpath "{home}"))') < rules.index(f'(deny file-write* (subpath "{data}"))')


@pytest.mark.skipif(shutil.which("git") is None, reason="git is not installed")
def test_the_gits_config_hooks_and_worktrees_cannot_be_written_in_any_repository(world: tuple[Path, Path, Path]) -> None:
    root, home, data = world
    repo = home / "project"
    repo.mkdir()
    git = ["git", "-c", "user.name=t", "-c", "user.email=t@example.com", "-C", str(repo)]
    subprocess.run([*git, "init", "-q"], check=True)
    subprocess.run([*git, "commit", "-q", "--allow-empty", "-m", "x"], check=True)
    subprocess.run([*git, "worktree", "add", "-q", str(root / "wt")], check=True)
    text = profile(data, home)
    for rel in (".git/config", ".git/hooks/pre-commit", ".git/worktrees/wt/gitdir", ".git/worktrees/wt/config.worktree"):
        assert plain(f"echo x >> '{repo}/{rel}'") == 0, f"positive control: {rel} is writable without the sandbox"
        (repo / rel).write_text("")
        assert sandboxed(text, f"echo '[core]' > '{repo}/{rel}'") != 0, rel
        assert (repo / rel).read_text() == "", rel
    assert sandboxed(text, f"echo ok > '{repo}/a.txt'") == 0  # the project itself stays writable


def test_a_folder_outside_home_and_temp_is_refused_and_one_in_home_or_temp_is_not(world: tuple[Path, Path, Path]) -> None:
    root, home, data = world
    real_home = Path.home()
    outside = real_home / f".{PROBE}"  # a real folder that is NOT the profile's home here
    outside.mkdir()
    try:
        assert plain(f"echo x > '{outside}/a'") == 0, "positive control"
        text = profile(data, home)
        assert sandboxed(text, f"echo x > '{outside}/b'") != 0 and not (outside / "b").exists()
        assert sandboxed(text, f"echo x > '{home}/ok.txt'") == 0
        assert sandboxed(text, f"echo x > '{root}/ok.txt'") == 0  # the temp folder the test lives in
        assert sandboxed(profile(data, real_home), f"echo x > '{outside}/c'") == 0  # it IS the home folder for this profile: the user's own projects stay writable
    finally:
        shutil.rmtree(outside, ignore_errors=True)


def test_a_chats_work_folder_is_still_writable_and_the_data_folder_still_is_not(world: tuple[Path, Path, Path]) -> None:
    _root, home, data = world
    work = data / "workspaces" / "w" / "chats" / "c" / "work"
    (data / "prefs.json").write_text("{}")
    text = profile(data, home)
    assert sandboxed(text, f"mkdir -p '{work}/sub' && echo ok > '{work}/sub/a.txt'", work) == 0
    assert sandboxed(text, f"echo x >> '{data}/prefs.json'") != 0 and (data / "prefs.json").read_text() == "{}"


def probes() -> list[tuple[str, Path]]:
    found: list[tuple[str, Path]] = []
    for label, pattern in (
        ("python.org site-packages", "/Library/Frameworks/Python.framework/Versions/*/lib/python*/site-packages"),
        ("Homebrew uv Cellar folder", "/opt/homebrew/Cellar/uv/*/bin"),
        ("Homebrew node@24 Cellar folder", "/opt/homebrew/Cellar/node@24/*/bin"),
        ("Homebrew bin", "/opt/homebrew/bin"),
    ):
        found += [(label, Path(p)) for p in sorted(glob.glob(pattern))[:1]]
    return found


@pytest.mark.parametrize(("label", "folder"), probes() or [pytest.param("none", Path("/nonexistent"), marks=pytest.mark.skip(reason="none of these folders exist here"))])
def test_a_write_into_a_folder_that_runs_programs_is_refused_under_the_real_profile(label: str, folder: Path, world: tuple[Path, Path, Path]) -> None:
    _root, home, data = world
    target = folder / f"{PROBE}.pth" if "site-packages" in label else folder / PROBE
    wrote = plain(f"echo x > '{target}' 2>/dev/null") == 0  # positive control, when this user may write there at all
    target.unlink(missing_ok=True)
    if not wrote:
        pytest.skip(f"{label} is not writable without the sandbox for this user, so the sandbox has nothing to add here")
    try:
        assert sandboxed(profile(data, Path.home()), f"echo x > '{target}'") != 0, label
        assert not target.exists(), label
    finally:
        target.unlink(missing_ok=True)


@pytest.mark.parametrize("rel", [".local/bin", ".local/share/uv", ".cargo/bin", ".bun/bin", ".volta/bin", ".pyenv/shims", ".nvm", ".npm-global/bin", "bin"])
def test_the_places_in_home_that_hold_programs_are_read_only_even_though_home_is_writable(rel: str, world: tuple[Path, Path, Path]) -> None:
    _root, home, data = world
    (home / rel).mkdir(parents=True)
    text = profile(data, home)
    assert sandboxed(text, f"echo x > '{home / rel}/{PROBE}'") != 0, rel
    assert sandboxed(text, f"echo x > '{home}/{PROBE}'") == 0  # positive control: home itself


def test_uv_python3_and_npm_still_start_under_the_profile(world: tuple[Path, Path, Path]) -> None:
    _root, _home, data = world
    text = profile(data, Path.home())
    for command in ("python3 -c 'print(1)'", "uv --version", "/opt/homebrew/opt/node@24/bin/npm --version", "git --version"):
        binary = command.split()[0]
        if shutil.which(binary) is None and not Path(binary).exists():
            continue
        assert plain(f"{command} >/dev/null 2>&1") == 0, f"positive control: {command}"
        assert sandboxed(text, f"{command} >/dev/null 2>&1") == 0, command
