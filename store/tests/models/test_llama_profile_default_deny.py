"""The llama-server profile denies writes EVERYWHERE and allows back only the temp folders, the devices and the folders it is told about (Opus reviews of #499).

A list of folders to refuse leaves every folder not on the list writable: a `.pth` file in the python.org site-packages, and then in `~/Library/Python/*/
site-packages` (the whole home folder had been allowed back), ran in the next unwrapped python3. Real sandbox-exec, each refusal next to a positive control
that the same write works without the sandbox (or in a place the profile allows).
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


def profile(data: Path, home: Path, code: list[Path] | None = None, projects: list[Path] | None = None) -> str:
    return llama_profile(data_dir=data, aliases=[], code_dirs=code or [], home=home, project_dirs=projects or [])


@pytest.fixture
def world(tmp_path: Path) -> Iterator[tuple[Path, Path, Path]]:
    root = tmp_path.resolve()
    home, data = root / "home", root / "home" / ".margin"
    (data / "workspaces" / "w" / "chats" / "c" / "work").mkdir(parents=True)
    yield root, home, data


def test_the_profile_denies_every_write_first_and_allows_back_only_temp_devices_and_the_named_folders(world: tuple[Path, Path, Path]) -> None:
    _root, home, data = world
    project = home / "proj"
    text = llama_profile(data_dir=data, aliases=[], code_dirs=[], home=home, project_dirs=[project])
    rules = [ln for ln in text.splitlines() if ln.strip()]
    assert rules[:3] == ["(version 1)", "(allow default)", "(deny file-write*)"]
    allows = {ln for ln in rules if ln.startswith("(allow file-write* (subpath")}
    assert allows == {f'(allow file-write* (subpath "{p}"))' for p in ("/private/tmp", "/private/var/folders", "/private/var/tmp", "/dev", str(project))}
    assert f'(allow file-write* (subpath "{home}"))' not in rules, "the whole home folder must not be allowed back"
    assert rules.index(f'(allow file-write* (subpath "{project}"))') < rules.index(f'(deny file-write* (subpath "{data}"))')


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


@pytest.fixture
def scratch() -> Iterator[Path]:
    """A folder in the REAL home (not in temp), removed afterwards: the profile's home is elsewhere, so it is outside everything the profile allows."""
    folder = Path.home() / f".{PROBE}"
    (folder / "proj").mkdir(parents=True)
    (folder / "other").mkdir()
    try:
        yield folder
    finally:
        shutil.rmtree(folder, ignore_errors=True)


def test_a_folder_in_home_is_refused_unless_it_is_named_and_temp_is_allowed(world: tuple[Path, Path, Path], scratch: Path) -> None:
    root, home, data = world
    assert plain(f"echo x > '{scratch}/other/a'") == 0, "positive control"
    text = profile(data, Path.home(), projects=[scratch / "proj"])
    assert sandboxed(text, f"echo x > '{scratch}/proj/a'") == 0, "a named folder is writable"
    assert sandboxed(text, f"echo x > '{scratch}/other/b'") != 0 and not (scratch / "other" / "b").exists(), "a sibling is not"
    assert sandboxed(text, f"echo x > '{Path.home()}/{PROBE}-top'") != 0 and not (Path.home() / f"{PROBE}-top").exists(), "nor is home itself"
    assert sandboxed(text, f"echo x > '{root}/ok.txt'") == 0, "temp"
    assert sandboxed(text, "echo x > /dev/null") == 0, "devices"


HOME_PROBES = (  # the writable-by-the-user places Opus found open after the home folder was allowed back (the review of #499, round 2)
    "Desktop",
    ".cache/uv",
    ".npm/_npx",
    ".claude",
    ".vscode/extensions",
    ".ipython/profile_default/startup",
    "Library/Python/*/lib/python/site-packages",
    "Library/Python/*/lib/python*/site-packages",
)


def home_targets() -> list[pytest.ParameterSet]:
    found = []
    for rel in HOME_PROBES:
        hit = sorted(glob.glob(str(Path.home() / rel)))
        found += [pytest.param(Path(hit[0]), id=rel)] if hit else []
    return found or [pytest.param(Path("/nonexistent"), marks=pytest.mark.skip(reason="none of these folders exist here"))]


@pytest.mark.parametrize("folder", home_targets())
def test_a_place_in_home_that_other_programs_run_code_from_is_refused_under_the_real_profile(folder: Path, world: tuple[Path, Path, Path]) -> None:
    _root, _home, data = world
    target = folder / f"{PROBE}.pth" if "site-packages" in str(folder) else folder / PROBE
    wrote = plain(f"echo x > '{target}' 2>/dev/null") == 0  # positive control: this user may write there
    target.unlink(missing_ok=True)
    if not wrote:
        pytest.skip(f"{folder.name} is not writable without the sandbox for this user")
    try:
        assert sandboxed(profile(data, Path.home()), f"echo x > '{target}'") != 0
        assert not target.exists()
    finally:
        target.unlink(missing_ok=True)


@pytest.mark.skipif(shutil.which("git") is None, reason="git is not installed")
def test_a_repository_in_a_named_folder_cannot_have_its_git_moved_replaced_or_configured(scratch: Path) -> None:
    """Opus, round 2: move a repo's `.git` away, write a `.git` FILE pointing at it, add `core.fsmonitor`: a later unwrapped `git status` ran the command."""
    repo = scratch / "proj" / "repo"
    repo.mkdir()
    git = ["git", "-c", "user.name=t", "-c", "user.email=t@example.com", "-C", str(repo)]
    subprocess.run([*git, "init", "-q"], check=True)
    subprocess.run([*git, "commit", "-q", "--allow-empty", "-m", "x"], check=True)
    text = profile(scratch / "data", Path.home(), projects=[scratch / "proj"])
    assert sandboxed(text, f"echo ok > '{repo}/a.txt'") == 0, "the project itself stays writable"
    assert sandboxed(text, f"mv '{repo}/.git' '{repo}/.git-moved'") != 0 and (repo / ".git").is_dir()
    assert sandboxed(text, f"echo '[core]' >> '{repo}/.git/config'") != 0
    assert sandboxed(text, f"mv '{repo}/.git' '{scratch}/proj/away'") != 0 and (repo / ".git").is_dir()
    assert sandboxed(text, f"echo '[core]' >> '{repo}/.GIT/config'") != 0, "another spelling of the same name (the disk ignores case)"
    (repo / ".git").rename(repo / ".git-away")  # what an unsandboxed attacker would do first; the sandboxed write of the pointer file must still fail
    try:
        assert sandboxed(text, f"echo 'gitdir: {repo}/.git-away' > '{repo}/.git'") != 0
    finally:
        (repo / ".git-away").rename(repo / ".git")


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


def test_uv_python3_and_npm_still_start_under_the_profile(world: tuple[Path, Path, Path]) -> None:
    _root, _home, data = world
    text = profile(data, Path.home())
    for command in ("python3 -c 'print(1)'", "uv --version", "/opt/homebrew/opt/node@24/bin/npm --version", "git --version"):
        binary = command.split()[0]
        if shutil.which(binary) is None and not Path(binary).exists():
            continue
        assert plain(f"{command} >/dev/null 2>&1") == 0, f"positive control: {command}"
        assert sandboxed(text, f"{command} >/dev/null 2>&1") == 0, command
