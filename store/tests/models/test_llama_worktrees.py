"""Git worktrees of a project folder are writable for llama-server's own file tools by default (board C-285, owner decision 2026-12-11).

Unit tests use real temp repositories and `git worktree add`. The sandbox proof builds the real profile (`llama_profile.main --print`, as `run.sh` does) and
runs writes under the real `sandbox-exec`, each refusal next to a positive control.
"""

from __future__ import annotations

import json
import os
import shutil
import subprocess
import uuid
from collections.abc import Iterator
from pathlib import Path

import pytest

from chatstore import llama_projects, llama_worktrees
from chatstore.llama_profile import main
from chatstore.llama_projects import project_folders

GIT = shutil.which("git")
needs_git = pytest.mark.skipif(GIT is None, reason="git is not installed")
SANDBOX_EXEC = "/usr/bin/sandbox-exec"
PROBE = f"zz-margin-wt-{uuid.uuid4().hex[:8]}"


def git(cwd: Path, *args: str) -> None:
    env = {"PATH": os.environ["PATH"], "HOME": str(cwd), "GIT_AUTHOR_NAME": "t", "GIT_AUTHOR_EMAIL": "t@t", "GIT_COMMITTER_NAME": "t", "GIT_COMMITTER_EMAIL": "t@t"}
    subprocess.run(["git", "-C", str(cwd), *args], check=True, capture_output=True, env=env)


def make_repo(base: Path, trees: tuple[str, ...] = ("a", "b"), parent: str = "wt") -> tuple[Path, Path]:
    """`base/repo` with one commit and worktrees `base/<parent>/<name>`; returns (repo, parent folder)."""
    repo = base / "repo"
    repo.mkdir()
    git(repo, "init", "-q", "-b", "main")
    (repo / "f").write_text("x")
    git(repo, "add", "f")
    git(repo, "commit", "-q", "-m", "one")
    for name in trees:
        git(repo, "worktree", "add", "-q", "-b", f"br-{name}", str(base / parent / name))
    return repo, base / parent


def world(tmp: Path) -> tuple[Path, Path, Path]:
    root = tmp.resolve()
    data, home = root / "data", root / "home"
    (data / "workspaces" / "w").mkdir(parents=True)
    home.mkdir()
    return root, data, home


def open_folder(data: Path, folder: Path) -> None:
    (data / "workspace.json").write_text(json.dumps({"path": str(folder), "recent": []}))


@needs_git
def test_the_repo_its_worktrees_and_the_folder_holding_only_worktrees_are_returned(tmp_path: Path) -> None:
    root, data, home = world(tmp_path)
    repo, parent = make_repo(root)
    open_folder(data, repo)
    assert set(project_folders(data, home)) == {repo, parent, parent / "a", parent / "b"}


@needs_git
def test_a_parent_that_also_holds_something_else_gives_only_the_worktrees(tmp_path: Path) -> None:
    root, data, home = world(tmp_path)
    repo, parent = make_repo(root)
    open_folder(data, repo)
    (parent / "unrelated").mkdir()
    assert set(project_folders(data, home)) == {repo, parent / "a", parent / "b"}
    shutil.rmtree(parent / "unrelated")
    (parent / "notes.txt").write_text("x")
    assert set(project_folders(data, home)) == {repo, parent / "a", parent / "b"}
    (parent / "notes.txt").unlink()
    (parent / ".DS_Store").write_text("x")
    assert parent in project_folders(data, home), ".DS_Store is ignored"


@needs_git
def test_a_folder_that_looks_like_a_worktree_but_is_not_registered_blocks_the_parent(tmp_path: Path) -> None:
    root, data, home = world(tmp_path)
    repo, parent = make_repo(root)
    open_folder(data, repo)
    (parent / "copy").mkdir()
    (parent / "copy" / ".git").write_text(f"gitdir: {repo}/.git/worktrees/a\n")
    assert parent not in project_folders(data, home)


@needs_git
def test_worktrees_are_found_from_a_worktree_too_without_recursing(tmp_path: Path) -> None:
    root, data, home = world(tmp_path)
    repo, parent = make_repo(root)
    open_folder(data, parent / "a")
    assert set(project_folders(data, home)) == {parent / "a", repo, parent / "b"}, "the main repository too; no parent: each holds the open folder"


def test_git_missing_not_a_repo_and_a_broken_entry_raise_nothing(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    root, data, home = world(tmp_path)
    plain = root / "plain"
    plain.mkdir()
    open_folder(data, plain)
    assert project_folders(data, home) == [plain]
    if GIT is None:
        return
    repo, parent = make_repo(root, ("a", "b"))
    open_folder(data, repo)
    shutil.rmtree(parent / "a")  # the entry stays registered, the folder is gone
    assert set(project_folders(data, home)) == {repo, parent, parent / "b"}, "the broken one is skipped; what is left is only worktrees"
    monkeypatch.setenv("PATH", "/nonexistent")
    assert project_folders(data, home) == [repo]


@needs_git
def test_a_worktree_that_is_home_or_inside_the_data_folder_is_refused(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    root, data, home = world(tmp_path)
    repo, parent = make_repo(root, ("a",))
    open_folder(data, repo)
    inside = data / "workspaces" / "w" / "tree"
    inside.mkdir()
    monkeypatch.setattr(llama_projects, "listed_worktrees", lambda _p: [home, inside, root, Path("/"), parent / "a"])
    monkeypatch.setattr(llama_projects, "whole_parents", lambda _p, _t: [])
    assert project_folders(data, home) == [repo, parent / "a"]


@needs_git
def test_a_parent_above_a_guarded_folder_is_refused_even_when_it_holds_only_worktrees(tmp_path: Path) -> None:
    root, data, home = world(tmp_path)
    repo, _parent = make_repo(root, ("a",))
    lib = home / "Library"
    git(repo, "worktree", "add", "-q", "-b", "br-py", str(lib / "Python"))  # ~/Library holds only a registered worktree, and it is a guarded folder
    git(repo, "worktree", "add", "-q", "-b", "br-code", str(root / "codes" / "app"))
    open_folder(data, repo)
    found = project_folders(data, home, code_dirs=[str(root / "codes" / "app" / "x")])
    assert lib not in found, "the parent of ~/Library/Python"
    assert root / "codes" not in found, "the parent of a code folder"


@needs_git
def test_a_path_with_a_newline_is_skipped(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    root, _data, _home = world(tmp_path)
    repo, parent = make_repo(root, ("a",))
    out = f'worktree {repo}\nworktree "{root}/bad\\nname"\nworktree {parent}/a\n'
    monkeypatch.setattr(llama_worktrees, "_run", lambda cmd, env: subprocess.CompletedProcess(cmd, 0, out, ""))
    assert llama_worktrees.listed_worktrees(repo) == [parent / "a"]


@needs_git
def test_a_repository_cannot_name_a_folder_that_does_not_point_back_to_it(tmp_path: Path) -> None:
    root, data, home = world(tmp_path)
    repo, _parent = make_repo(root, ("a",))
    other = root / "elsewhere"
    other.mkdir()
    gitdir = repo / ".git" / "worktrees" / "a" / "gitdir"
    gitdir.write_text(str(other / ".git") + "\n")  # `worktree list` now reports `elsewhere`
    open_folder(data, repo)
    assert other not in project_folders(data, home)


@needs_git
def test_a_symlinked_worktree_is_checked_by_its_real_path(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    root, data, home = world(tmp_path)
    repo, parent = make_repo(root, ("a",))
    open_folder(data, repo)
    link = root / "link-to-home"
    link.symlink_to(home)
    monkeypatch.setattr(llama_projects, "listed_worktrees", lambda _p: [link])
    monkeypatch.setattr(llama_projects, "whole_parents", lambda _p, _t: [])
    assert project_folders(data, home) == [repo], "a link to home is home"
    nice = root / "nice-link"
    nice.symlink_to(parent / "a")
    monkeypatch.setattr(llama_projects, "listed_worktrees", lambda _p: [llama_worktrees.Path(os.path.realpath(nice))])
    assert project_folders(data, home) == [repo, parent / "a"]


@needs_git
def test_listed_worktrees_resolves_a_link_in_the_git_output(tmp_path: Path) -> None:
    root, _data, _home = world(tmp_path)
    repo, parent = make_repo(root, ("a",))
    alias = root / "alias"
    alias.symlink_to(root)
    assert llama_worktrees.listed_worktrees(alias / "repo") == [parent / "a"]


@needs_git
@pytest.mark.parametrize("key,value", [("core.fsmonitor", "touch {marker}; echo"), ("core.hooksPath", "{hooks}"), ("core.pager", "touch {marker}"), ("alias.worktree", "!touch {marker}")])
def test_no_command_named_in_the_repository_config_runs(tmp_path: Path, key: str, value: str) -> None:
    root, data, home = world(tmp_path)
    repo, _parent = make_repo(root)
    marker = root / "MARKER"
    hooks = root / "hooks"
    hooks.mkdir()
    for hook in ("post-checkout", "reference-transaction", "fsmonitor-watchman"):
        (hooks / hook).write_text(f"#!/bin/sh\ntouch '{marker}'\n")
        (hooks / hook).chmod(0o755)
    git(repo, "config", key, value.format(marker=marker, hooks=hooks))
    open_folder(data, repo)
    assert len(project_folders(data, home)) == 4
    assert not marker.exists(), "no config or hook command ran"


@needs_git
def test_git_gets_a_clean_environment_and_the_guards_on_its_command_line(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    root, _data, _home = world(tmp_path)
    repo, _parent = make_repo(root, ("a",))
    seen: list[tuple[list[str], dict[str, str]]] = []
    real = subprocess.run

    def spy(cmd: list[str], env: dict[str, str]) -> subprocess.CompletedProcess[str]:
        seen.append((cmd, env))
        return real(cmd, capture_output=True, text=True, timeout=5, env=env, check=False)

    monkeypatch.setenv("GIT_DIR", "/nonexistent")
    monkeypatch.setenv("GIT_CONFIG_COUNT", "1")
    monkeypatch.setattr(llama_worktrees, "_run", spy)
    assert llama_worktrees.listed_worktrees(repo) == [root / "wt" / "a"]
    cmd, env = seen[0]
    assert "core.fsmonitor=" in cmd and "core.hooksPath=/dev/null" in cmd and "shell" not in cmd
    assert set(env) <= {"PATH", "HOME"}


# ---- real sandbox-exec ----

@pytest.fixture
def scratch() -> Iterator[Path]:
    """A folder in the REAL home, outside everything the profile allows by itself (temp is allowed, so the temp folder cannot show a refusal)."""
    folder = Path.home() / f".{PROBE}"
    folder.mkdir()
    try:
        yield folder
    finally:
        shutil.rmtree(folder, ignore_errors=True)


def sandboxed(text: str, command: str) -> int:
    return subprocess.run([SANDBOX_EXEC, "-p", text, "/bin/sh", "-c", command], capture_output=True, check=False).returncode


def plain(command: str) -> int:
    return subprocess.run(["/bin/sh", "-c", command], capture_output=True, check=False).returncode


@needs_git
@pytest.mark.skipif(not os.path.exists(SANDBOX_EXEC), reason="sandbox-exec is not on this machine")
def test_the_real_profile_allows_worktrees_and_still_refuses_git_and_everything_else(scratch: Path, tmp_path: Path, capsys: pytest.CaptureFixture[str]) -> None:
    _root, data, _home = world(tmp_path)
    repo, parent = make_repo(scratch)
    (scratch / "sibling").mkdir()
    open_folder(data, repo)
    assert main(["--print", "--data-dir", str(data), "--home", str(Path.home())]) == 0
    text = capsys.readouterr().out
    assert plain(f"echo x > '{scratch}/sibling/p'") == 0, "positive control"
    assert sandboxed(text, f"echo x > '{repo}/new.txt'") == 0, "the project itself"
    assert sandboxed(text, f"echo x > '{parent}/a/new.txt'") == 0, "a worktree"
    assert sandboxed(text, f"mkdir '{parent}/later' && echo x > '{parent}/later/new.txt'") == 0, "a worktree folder made later under the allowed parent"
    assert sandboxed(text, f"echo x > '{parent}/a/.git'") != 0, "the pointer file"
    assert sandboxed(text, f"echo x >> '{repo}/.git/config'") != 0, "the main repository's config"
    assert sandboxed(text, f"echo x > '{repo}/.git/worktrees/a/gitdir'") != 0, "the worktree's admin folder"
    assert sandboxed(text, f"echo x > '{scratch}/sibling/p'") != 0, "a sibling of the parent"
    desktop = Path.home() / "Desktop" / f"{PROBE}.txt"
    pth = Path.home() / "Library" / "Python" / f"{PROBE}.pth"
    for target in (desktop, pth):
        if plain(f"echo x > '{target}' 2>/dev/null") == 0:  # positive control where the folder exists and is writable for this user
            target.unlink(missing_ok=True)
            assert sandboxed(text, f"echo x > '{target}'") != 0 and not target.exists()
    assert (parent / "later" / "new.txt").exists() and not (parent / "a" / ".git").read_text().startswith("x")
