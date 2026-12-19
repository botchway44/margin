"""The llama-server profile against a REAL sandbox-exec, with plain shell commands (no model): the attacks found in the Opus review of #480."""

from __future__ import annotations

import os
import subprocess
import time
from pathlib import Path

import pytest

from chatstore.llama_profile import llama_profile

SANDBOX_EXEC = "/usr/bin/sandbox-exec"
pytestmark = pytest.mark.skipif(not os.path.exists(SANDBOX_EXEC), reason="sandbox-exec is not on this machine")


class World:
    def __init__(self, root: Path) -> None:
        self.root = root.resolve()
        self.home = self.root / "home"
        self.data = self.home / ".margin"
        self.chat = self.data / "workspaces" / "w" / "chats" / "c"
        self.outer = self.root / "outer"
        self.repo = self.outer / "repo"
        self.cellar = self.root / "cellar" / "llama.cpp" / "1"
        for folder in (self.chat / "work", self.chat / "jobs" / "j", self.repo / "store", self.repo / "ui", self.cellar / "bin", self.cellar / "lib", self.home / "Library" / "LaunchAgents", self.home / ".ssh", self.root / "project"):
            folder.mkdir(parents=True)
        for path, text in ((self.data / "prefs.json", "{}"), (self.repo / "store" / "guard.py", "# guard"), (self.repo / "run.sh", "# run"), (self.cellar / "lib" / "libllama.dylib", "lib"), (self.home / ".ssh" / "authorized_keys", "k"), (self.home / ".gitconfig", "# git")):
            path.write_text(text)
        self.text = llama_profile(data_dir=self.data, aliases=[], code_dirs=[self.repo, self.cellar], home=self.home)

    def run(self, command: str) -> int:
        return subprocess.run([SANDBOX_EXEC, "-p", self.text, "/bin/sh", "-c", command], capture_output=True, check=False, cwd=self.chat / "work").returncode


@pytest.fixture
def world(tmp_path: Path) -> World:
    return World(tmp_path)


def test_a_protected_folder_cannot_be_renamed_edited_and_renamed_back(world: World) -> None:
    world.run(f"cd '{world.root}' && mv outer outer.tmp && echo GUTTED > outer.tmp/repo/store/guard.py && mv outer.tmp outer")
    assert (world.repo / "store" / "guard.py").read_text() == "# guard" and world.outer.is_dir()


def test_a_folder_above_the_launch_agents_cannot_be_renamed_either(world: World) -> None:
    world.run(f"cd '{world.home}' && mv Library Lib.tmp && echo x > Lib.tmp/LaunchAgents/evil.plist && mv Lib.tmp Library")
    assert not (world.home / "Library" / "LaunchAgents" / "evil.plist").exists() and (world.home / "Library").is_dir()


def test_the_version_folder_of_the_binary_with_its_libraries_is_protected_too(world: World) -> None:
    world.run(f"echo x > '{world.cellar}/lib/libllama.dylib'; mv '{world.cellar}' '{world.cellar}.old'")
    assert (world.cellar / "lib" / "libllama.dylib").read_text() == "lib" and world.cellar.is_dir()


def test_the_whole_code_folder_is_protected_not_only_store(world: World) -> None:
    assert world.run(f"echo x >> '{world.repo}/run.sh'") != 0
    assert (world.repo / "run.sh").read_text() == "# run"


def test_keys_and_the_git_config_cannot_be_written(world: World) -> None:
    world.run(f"echo x >> '{world.home}/.ssh/authorized_keys'; echo x >> '{world.home}/.gitconfig'")
    assert (world.home / ".ssh" / "authorized_keys").read_text() == "k" and (world.home / ".gitconfig").read_text() == "# git"


def test_a_job_work_folder_that_does_not_exist_yet_can_be_made_and_written(world: World) -> None:
    assert world.run(f"mkdir -p '{world.chat}/jobs/j/work/sub' && echo ok > '{world.chat}/jobs/j/work/sub/a.txt'") == 0
    assert (world.chat / "jobs" / "j" / "work" / "sub" / "a.txt").read_text().strip() == "ok"


def test_a_run_chats_work_folder_can_be_written(world: World) -> None:
    run = world.chat / "jobs" / "j" / "runs" / "1"
    run.mkdir(parents=True)
    assert world.run(f"mkdir -p '{run}/work' && echo ok > '{run}/work/a.txt'") == 0
    assert world.run(f"echo x > '{run}/log.jsonl'") != 0


def test_a_folder_the_person_works_in_is_still_fully_writable_and_renamable(world: World) -> None:
    assert world.run(f"cd '{world.root}' && mkdir project/sub && echo ok > project/sub/a.txt && mv project project2 && mv project2 project") == 0


def test_an_app_started_with_open_does_not_run_outside_the_sandbox(world: World, tmp_path: Path) -> None:
    """The Opus review of #480 wrote a tiny .app in a project folder and ran `open -g` on it: it started OUTSIDE the profile, read prefs.json and appended to it."""
    def make_app(folder: Path, marker: Path) -> Path:
        app = folder / "T.app"
        (app / "Contents" / "MacOS").mkdir(parents=True)
        (app / "Contents" / "Info.plist").write_text('<?xml version="1.0"?><plist version="1.0"><dict><key>CFBundleExecutable</key><string>t</string><key>CFBundleIdentifier</key><string>test.t</string><key>CFBundlePackageType</key><string>APPL</string></dict></plist>')
        script = app / "Contents" / "MacOS" / "t"
        script.write_text(f"#!/bin/sh\necho started > '{marker}'\n")
        script.chmod(0o755)
        return app

    control = make_app(world.root / "project", world.root / "control.marker")
    subprocess.run(["/usr/bin/open", "-g", str(control)], check=False, capture_output=True)  # unsandboxed: the route exists on this Mac
    time.sleep(3)
    if not (world.root / "control.marker").exists():
        pytest.skip("open -g does not run a test app on this Mac, so this route cannot be shown here")
    (world.root / "project2").mkdir()
    inside = make_app(world.root / "project2", world.root / "inside.marker")
    world.run(f"/usr/bin/open -g '{inside}'")
    time.sleep(3)
    assert not (world.root / "inside.marker").exists()
