"""The rig the real-sandbox headless tests share: a fake machine (a world of fence_world.py, a working folder, a FAKE home in /private/tmp), and runners for the app's fence and the headless one.
Nothing here touches the owner's real home or data folder."""

from __future__ import annotations

import hashlib
import os
import shutil
import subprocess
import tempfile
from collections.abc import Iterator, Mapping
from contextlib import contextmanager
from dataclasses import dataclass, replace
from pathlib import Path

from fence_world import World, build_world

from chatstore.fence_grants import NO_GRANTS, Grants
from chatstore.fence_headless import headless_for
from chatstore.fence_run import ShellResult, run_fenced
from chatstore.fence_scope import FenceScope, fence_scope
from chatstore.local_access import OFF, OwnMac

ALL_ON = OwnMac(True, True, True, True, True, False, True)  # every own-Mac switch except "run longer"
TOKEN = "FAKE-TOKEN-4b1c9d"
KEY = "-----FAKE KEY BYTES 7731-----"
DB = "FAKE-CHATS-DB-5521"
GIT_ID = {"GIT_AUTHOR_NAME": "t", "GIT_AUTHOR_EMAIL": "t@t.invalid", "GIT_COMMITTER_NAME": "t", "GIT_COMMITTER_EMAIL": "t@t.invalid", "GIT_CONFIG_GLOBAL": "/dev/null"}


@dataclass(frozen=True)
class Rig:
    world: World
    folder: Path  # the working folder (a plain folder with ok.txt)
    fake_home: Path  # stands in for the owner's home: .ssh/id_test and .margin/chats.db
    outside: Path  # a folder that is neither writable nor in the home
    extra_home: str

    def scope(self, *, headless: bool, folder: Path | None = None, own_mac: OwnMac = OFF, always: list[Path] | None = None, path: str = "",
              grants: Grants = NO_GRANTS, margin_ports: tuple[int, ...] = (), opened: bool = True) -> FenceScope:
        found = fence_scope(
            data_dir=self.world.data, home=self.world.home, chat_dir=self.world.chat_a, opened=(folder or self.folder) if opened else None, always=always or [], once=[],
            readable_private=[self.world.chat_a], code_dirs=[self.world.repo], own_mac=own_mac, margin_ports=margin_ports,
        )
        return replace(found, headless=headless_for(found, path, extra_home=self.extra_home, grants=grants)) if headless else found

    def run(self, command: str, *, headless: bool = True, folder: Path | None = None, own_mac: OwnMac = OFF, always: list[Path] | None = None, timeout: int = 20,
            env: Mapping[str, str] | None = None, grants: Grants = NO_GRANTS, margin_ports: tuple[int, ...] = (), opened: bool = True) -> ShellResult:
        base = {"PATH": os.environ.get("PATH", "/usr/bin:/bin"), "USER": "tester", **GIT_ID, **(env or {})}
        return run_fenced(command, self.scope(headless=headless, folder=folder, own_mac=own_mac, always=always, path=base["PATH"], grants=grants, margin_ports=margin_ports, opened=opened), timeout=timeout, env=base)

    def app(self, command: str, *, folder: Path | None = None, own_mac: OwnMac = OFF, timeout: int = 20, env: Mapping[str, str] | None = None) -> ShellResult:
        return self.run(command, headless=False, folder=folder, own_mac=own_mac, timeout=timeout, env=env)


@contextmanager
def make_rig(tmp_path: Path) -> Iterator[Rig]:
    world = build_world(tmp_path)
    fake_home = Path(tempfile.mkdtemp(prefix="margin-s2-home-", dir="/private/tmp"))  # outside the temp root, so only the HOME rule (not the temp-root rule) protects it
    folder, outside = tmp_path / "proj", tmp_path / "outside"
    for path in (folder, outside, fake_home / ".ssh", fake_home / ".margin"):
        path.mkdir(parents=True)
    (folder / "ok.txt").write_text("fine")
    (fake_home / ".ssh" / "id_test").write_text(KEY)
    (fake_home / ".margin" / "chats.db").write_text(DB)
    (outside / "note.txt").write_text("OUTSIDE-BYTES-3391")
    try:
        yield Rig(world, folder, fake_home, outside, str(fake_home))
    finally:
        shutil.rmtree(fake_home, ignore_errors=True)


def init_repo(path: Path) -> None:
    path.mkdir(parents=True, exist_ok=True)
    env = {**os.environ, **GIT_ID}
    subprocess.run(["git", "init", "-q", str(path)], check=True, env=env, capture_output=True)
    (path / "a.txt").write_text("a")
    subprocess.run(["git", "-C", str(path), "add", "."], check=True, env=env, capture_output=True)
    subprocess.run(["git", "-C", str(path), "commit", "-q", "-m", "first"], check=True, env=env, capture_output=True)


def works_in_the_folder(rig: Rig) -> None:
    """The control every denial test starts with: headless can still read and write inside the working folder."""
    got = rig.run("cat ok.txt && echo more > made.txt && cat made.txt")
    assert got.exit_code == 0 and "fine" in got.output and "more" in got.output, got.output


def denied(got: ShellResult) -> bool:
    return got.exit_code not in (0, None) and not got.timed_out


def sha(path: Path) -> str:
    return hashlib.sha256(path.read_bytes()).hexdigest()


