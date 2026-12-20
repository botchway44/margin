"""C-269: the fenced shell starts in THE CHAT'S OWN folder, named by the store's record of the chat, never by the request (docs/plans/c269-chat-folder.md).

Function tests on `shell_start.start_folder`, tests through the real server with `run_fenced` replaced by a recorder (so the scope a command got can be read), and one
real-sandbox test (`MARGIN_REAL_SANDBOX_TESTS=1`, a fake home in a temp folder, never the owner's data or ports)."""

from __future__ import annotations

import json
import os
import sys
import threading
import urllib.error
import urllib.request
from collections.abc import Iterator
from pathlib import Path

import pytest
from fence_world import World, build_world

from chatstore import shell_routes, shell_start
from chatstore.chatdirs import ChatDirs
from chatstore.db import Store
from chatstore.fence_run import SANDBOX_EXEC, ShellResult
from chatstore.fence_scope import FenceScope
from chatstore.server import make_server

ORIGIN = "http://app.local"
REAL = os.environ.get("MARGIN_REAL_SANDBOX_TESTS") == "1"


class Recorder:
    def __init__(self) -> None:
        self.scopes: list[FenceScope] = []

    def __call__(self, command: str, scope: FenceScope, *, timeout: int = 120, **_: object) -> ShellResult:
        self.scopes.append(scope)
        return ShellResult(0, "fake", False, False, 0.0)


class Rig:
    def __init__(self, world: World, tmp: Path) -> None:
        self.world = world
        self.dirs = ChatDirs.at(world.data)
        self.dirs.bind_workspaces(lambda conv: "w" if conv in ("a", "b") else None)
        for conv in ("b", "c"):
            self.dirs.chat(conv).mkdir(parents=True, exist_ok=True)
        self.store = Store(":memory:")
        self.project_a = tmp / "project-a"
        self.project_b = tmp / "project-b"
        self.open_folder = tmp / "open-folder"
        for folder in (self.project_a, self.project_b, self.open_folder):
            folder.mkdir()
        self.store.put("conversations", [{"id": "a", "cwd": str(self.project_a)}, {"id": "b", "cwd": str(self.project_b)}, {"id": "c"}])
        self.workspace_file = tmp / "workspace.json"
        self.workspace_file.write_text(json.dumps({"path": str(self.open_folder)}))
        self.token = ""
        self.base = ""

    def post(self, conv: str, body: dict[str, object], extra: dict[str, str] | None = None) -> int:
        headers = {"content-type": "application/json", "x-margin-ui": self.token, "x-conversation-id": conv, **(extra or {})}
        try:
            return urllib.request.urlopen(urllib.request.Request(self.base + "/api/shell/run", json.dumps(body).encode(), headers)).status
        except urllib.error.HTTPError as error:
            return error.code


@pytest.fixture
def rig(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> Iterator[tuple[Rig, Recorder]]:
    recorder = Recorder()
    monkeypatch.setattr(shell_routes, "run_fenced", recorder)
    monkeypatch.setattr(shell_routes, "fence_available", lambda: True)
    made = Rig(build_world(tmp_path), tmp_path)
    server = make_server(made.store, 0, {ORIGIN}, chat_dirs=made.dirs, data_root=made.world.data, home=made.world.home, workspace_file=made.workspace_file)
    threading.Thread(target=server.serve_forever, daemon=True).start()
    made.base = f"http://127.0.0.1:{server.server_port}"
    made.token = json.load(urllib.request.urlopen(urllib.request.Request(made.base + "/api/ui-token", headers={"Origin": ORIGIN, "Sec-Fetch-Site": "same-origin"})))["token"]
    try:
        yield made, recorder
    finally:
        server.shutdown()
        server.server_close()


def test_a_chat_with_its_own_folder_starts_there_not_in_the_open_folder(rig: tuple[Rig, Recorder]) -> None:
    made, rec = rig
    assert made.post("a", {"command": "pwd"}) == 200
    scope = rec.scopes[0]
    assert scope.cwd == made.project_a.resolve()
    assert made.project_a.resolve() in scope.writable
    assert made.open_folder.resolve() not in scope.writable  # the open folder is not writable from this chat (the page's check judged the chat's folder)


def test_two_chats_get_two_folders(rig: tuple[Rig, Recorder]) -> None:
    made, rec = rig
    assert made.post("a", {"command": "pwd"}) == 200 and made.post("b", {"command": "pwd"}) == 200
    assert [s.cwd for s in rec.scopes] == [made.project_a.resolve(), made.project_b.resolve()]


def test_a_hostile_body_or_header_cannot_name_the_start_folder(rig: tuple[Rig, Recorder]) -> None:
    made, rec = rig
    other = made.world.elsewhere
    body: dict[str, object] = {"command": "pwd", "cwd": str(other), "opened": str(other), "folder": str(other), "dir": str(other)}
    assert made.post("a", body, {"x-tool-cwd": str(other), "x-cwd": str(other), "x-opened": str(other)}) == 200
    scope = rec.scopes[0]
    assert scope.cwd == made.project_a.resolve() and other.resolve() not in scope.writable


def test_a_chat_without_its_own_folder_still_starts_in_the_open_folder(rig: tuple[Rig, Recorder]) -> None:
    made, rec = rig
    assert made.post("c", {"command": "pwd"}) == 200
    assert rec.scopes[0].cwd == made.open_folder.resolve()


def test_the_fence_still_refuses_an_unsafe_chat_folder(rig: tuple[Rig, Recorder]) -> None:
    made, rec = rig
    made.store.put("conversations", [{"id": "a", "cwd": str(made.world.home)}])  # the home folder: the fence's old deny
    assert made.post("a", {"command": "pwd"}) == 200
    scope = rec.scopes[0]
    assert scope.cwd == made.world.work.resolve() and made.world.home.resolve() not in scope.writable
    assert made.open_folder.resolve() not in scope.writable  # no silent widening to the open folder either


def test_a_stored_folder_that_is_gone_starts_in_work_not_the_open_folder(rig: tuple[Rig, Recorder]) -> None:
    made, rec = rig
    made.project_a.rmdir()
    assert made.post("a", {"command": "pwd"}) == 200
    scope = rec.scopes[0]
    assert scope.cwd == made.world.work.resolve() and made.open_folder.resolve() not in scope.writable


# ---- start_folder itself -----------------------------------------------------------------------------------------------------------------

def start(made: Rig, conv: str, current: str | None) -> Path | None:
    return shell_start.start_folder(conv=conv, store=made.store, dirs=made.dirs, data_dir=made.world.data, home=made.world.home, current=current)


def test_a_linked_chat_folder_is_not_a_start_folder(rig: tuple[Rig, Recorder]) -> None:
    made, _ = rig
    link = made.world.scratch / "link"
    link.symlink_to(made.project_a)
    made.store.put("conversations", [{"id": "a", "cwd": str(link)}])
    assert start(made, "a", str(made.open_folder)) is None


def test_a_relative_or_bad_chat_folder_is_not_a_start_folder(rig: tuple[Rig, Recorder]) -> None:
    made, _ = rig
    for bad in ("relative/dir", "/nonexistent-folder-xyz", "/", "a\x00b"):
        made.store.put("conversations", [{"id": "a", "cwd": bad}])
        assert start(made, "a", str(made.open_folder)) is None
    assert start(made, "../x", str(made.open_folder)) is None


def test_no_own_folder_and_a_workspace_with_other_attached_folders_starts_in_work(rig: tuple[Rig, Recorder]) -> None:
    made, _ = rig
    made.store.put("conversations", [{"id": "b"}])  # chat b is in workspace w
    folders = made.world.data / "workspaces" / "w" / "folders.json"
    folders.write_text(json.dumps({"version": 1, "folders": [{"path": str(made.project_a), "label": "pa", "added": 1, "access": "always"}]}))
    assert start(made, "b", str(made.open_folder)) is None  # the open folder is not one of the workspace's folders
    assert start(made, "b", str(made.project_a)) == made.project_a.resolve()


# ---- the real sandbox ----------------------------------------------------------------------------------------------------------------------

@pytest.mark.skipif(not REAL or sys.platform != "darwin" or not os.access(SANDBOX_EXEC, os.X_OK), reason="a real-sandbox test: set MARGIN_REAL_SANDBOX_TESTS=1 on a Mac with sandbox-exec")
def test_real_sandbox_pwd_prints_the_chat_folder(tmp_path: Path) -> None:
    made = Rig(build_world(tmp_path), tmp_path)
    folder = start(made, "a", str(made.open_folder))
    assert folder == made.project_a.resolve()
    status, answer = shell_routes.handle({"command": "pwd"}, conv="a", dirs=made.dirs, data_dir=made.world.data, home=made.world.home, opened=folder)
    assert status == 200 and str(answer["output"]).strip() == str(made.project_a.resolve())
    status, answer = shell_routes.handle({"command": "touch ../open-folder/x"}, conv="a", dirs=made.dirs, data_dir=made.world.data, home=made.world.home, opened=folder)
    assert not (made.open_folder / "x").exists()  # the old deny still holds: the open folder is not writable from this chat
