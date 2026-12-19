"""fence_nested.py: nested repositories and submodule links are detected (pure; the real attack is in test_shell_headless_system.py)."""

from __future__ import annotations

import os
import subprocess
from pathlib import Path

from chatstore.fence_nested import introduced, snapshot

GIT = {**os.environ, "GIT_AUTHOR_NAME": "t", "GIT_AUTHOR_EMAIL": "t@t.invalid", "GIT_COMMITTER_NAME": "t", "GIT_COMMITTER_EMAIL": "t@t.invalid", "GIT_CONFIG_GLOBAL": "/dev/null"}


def repo(path: Path) -> str:
    path.mkdir(parents=True, exist_ok=True)
    subprocess.run(["git", "init", "-q", str(path)], check=True, env=GIT, capture_output=True)
    (path / "a").write_text("a")
    subprocess.run(["git", "-C", str(path), "add", "."], check=True, env=GIT, capture_output=True)
    subprocess.run(["git", "-C", str(path), "commit", "-q", "-m", "x"], check=True, env=GIT, capture_output=True)
    return subprocess.run(["git", "-C", str(path), "rev-parse", "HEAD"], check=True, env=GIT, capture_output=True, text=True).stdout.strip()


def test_nothing_new_is_not_flagged(tmp_path: Path) -> None:
    repo(tmp_path / "r")
    before = snapshot(tmp_path / "r")
    (tmp_path / "r" / "b.txt").write_text("b")
    assert not introduced(before, snapshot(tmp_path / "r"))


def test_a_nested_git_folder_file_or_link_is_flagged(tmp_path: Path) -> None:
    for kind in ("folder", "file", "link"):
        top = tmp_path / kind
        repo(top)
        before = snapshot(top)
        (top / "sub").mkdir()
        if kind == "folder":
            (top / "sub" / ".git").mkdir()
        elif kind == "file":
            (top / "sub" / ".git").write_text("gitdir: ../elsewhere\n")
        else:
            (top / "sub" / ".git").symlink_to(tmp_path)
        assert introduced(before, snapshot(top)), kind


def test_a_gitlink_in_the_index_is_flagged(tmp_path: Path) -> None:
    top = tmp_path / "r"
    sha = repo(top)
    before = snapshot(top)
    subprocess.run(["git", "-C", str(top), "update-index", "--add", "--cacheinfo", f"160000,{sha},ghost"], check=True, env=GIT, capture_output=True)
    after = snapshot(top)
    assert after.gitlinks == {"ghost"} and introduced(before, after)


def test_what_was_already_there_is_not_blamed_on_the_command(tmp_path: Path) -> None:
    top = tmp_path / "r"
    sha = repo(top)
    (top / "old" / ".git").mkdir(parents=True)
    subprocess.run(["git", "-C", str(top), "update-index", "--add", "--cacheinfo", f"160000,{sha},oldlink"], check=True, env=GIT, capture_output=True)
    before = snapshot(top)
    assert before.repos == {os.path.join("old", ".git")} and before.gitlinks == {"oldlink"}
    assert not introduced(before, snapshot(top))


def test_node_modules_is_looked_into_for_a_package_repository_and_gitlinks_anywhere_are_seen(tmp_path: Path) -> None:
    top = tmp_path / "r"
    sha = repo(top)
    (top / "node_modules" / "pkg" / ".git").mkdir(parents=True)
    (top / "node_modules" / "@scope" / "pkg2" / ".git").mkdir(parents=True)
    (top / "node_modules" / "a" / "b" / "c" / "d" / ".git").mkdir(parents=True)  # a dependency tree is not walked this deep
    assert snapshot(top).repos == {os.path.join("node_modules", "pkg", ".git"), os.path.join("node_modules", "@scope", "pkg2", ".git")}
    subprocess.run(["git", "-C", str(top), "update-index", "--add", "--cacheinfo", f"160000,{sha},node_modules/a/b/c/d"], check=True, env=GIT, capture_output=True)
    assert snapshot(top).gitlinks == {"node_modules/a/b/c/d"}


def test_a_repository_made_in_node_modules_is_flagged(tmp_path: Path) -> None:
    top = tmp_path / "r"
    repo(top)
    before = snapshot(top)
    (top / "node_modules" / "evil" / ".git").mkdir(parents=True)
    assert introduced(before, snapshot(top))


def test_a_folder_without_a_git_folder_has_no_gitlinks(tmp_path: Path) -> None:
    (tmp_path / "plain").mkdir()
    assert snapshot(tmp_path / "plain").gitlinks == frozenset()


def test_a_walk_that_is_too_big_fails_closed(tmp_path: Path, monkeypatch) -> None:
    import chatstore.fence_nested as fn

    (tmp_path / "t").mkdir()
    for i in range(5):
        (tmp_path / "t" / f"f{i}").write_text("x")
    before = snapshot(tmp_path / "t")
    monkeypatch.setattr(fn, "MAX_ENTRIES", 2)
    assert introduced(before, snapshot(tmp_path / "t"))
