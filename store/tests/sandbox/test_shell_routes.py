"""POST /api/shell/run (board C-166 S6, docs/plans/shell-fence.md): the store route that runs a shell command inside the fence.

Function-level tests on `shell_routes` with the fake world of fence_world.py, plus ONE test through the real server. The fence itself is real
(sandbox-exec) in the two tests that need it and skipped only when sandbox-exec is missing; everywhere else `run_fenced` is replaced by a recorder
so the test can prove what scope a command got, or that nothing ran at all.
"""

from __future__ import annotations

import json
import os
import threading
import urllib.error
import urllib.request
from pathlib import Path

import pytest
from fence_world import World, build_world

from chatstore import fence_probe, shell_routes, sourcelog
from chatstore.chatdirs import ChatDirs
from chatstore.db import Store
from chatstore.fence_run import SANDBOX_EXEC, ShellResult
from chatstore.fence_scope import FenceScope
from chatstore.server import make_server

needs_fence = pytest.mark.skipif(not os.access(SANDBOX_EXEC, os.X_OK), reason="no sandbox-exec on this machine")
UNAVAILABLE = "The shell fence is not available on this Mac, so the shell is off. Restart Margin to retry."
ORIGIN = "http://app.local"


class Recorder:
    """Stands in for run_fenced: remembers every call."""

    def __init__(self) -> None:
        self.calls: list[tuple[str, FenceScope, int]] = []

    def __call__(self, command: str, scope: FenceScope, *, timeout: int = 120, **_: object) -> ShellResult:
        self.calls.append((command, scope, timeout))
        return ShellResult(0, "fake", False, False, 0.0)


@pytest.fixture
def world(tmp_path: Path) -> World:
    return build_world(tmp_path)


@pytest.fixture
def dirs(world: World) -> ChatDirs:
    found = ChatDirs.at(world.data)
    found.bind_workspaces(lambda conv: "w" if conv == "a" else None)
    return found


@pytest.fixture
def rec(monkeypatch: pytest.MonkeyPatch) -> Recorder:
    recorder = Recorder()
    monkeypatch.setattr(shell_routes, "run_fenced", recorder)
    monkeypatch.setattr(shell_routes, "fence_available", lambda: True)
    return recorder


def call(world: World, dirs: ChatDirs, body: dict[str, object], *, conv: str = "a", opened: Path | None = None) -> tuple[int, dict[str, object]]:
    return shell_routes.handle(body, conv=conv, dirs=dirs, data_dir=world.data, home=world.home, opened=opened)


def test_runs_in_the_chat_work_folder_with_its_scope(world: World, dirs: ChatDirs, rec: Recorder) -> None:
    status, answer = call(world, dirs, {"command": "echo hi", "timeout": 30})
    assert status == 200 and answer["exit_code"] == 0 and answer["output"] == "fake"
    assert set(answer) == {"exit_code", "output", "timed_out", "fence_refused", "seconds"}
    command, scope, timeout = rec.calls[0]
    assert command == "echo hi" and timeout == 30
    assert scope.cwd == world.work.resolve() and scope.writable == (world.work.resolve(),)


@pytest.mark.parametrize("command", [None, "", "   ", 5, ["ls"], "x" * (shell_routes.MAX_COMMAND + 1), "ls\x00"])
def test_bad_command_is_refused(world: World, dirs: ChatDirs, rec: Recorder, command: object) -> None:
    status, answer = call(world, dirs, {"command": command})
    assert 400 <= status < 500 and isinstance(answer["error"], str) and rec.calls == []


@pytest.mark.parametrize("timeout", [0, -3, "9", 1.5, True, [1]])
def test_bad_timeout_is_refused(world: World, dirs: ChatDirs, rec: Recorder, timeout: object) -> None:
    status, _ = call(world, dirs, {"command": "ls", "timeout": timeout})
    assert status == 400 and rec.calls == []


def test_timeout_is_capped(world: World, dirs: ChatDirs, rec: Recorder) -> None:
    assert call(world, dirs, {"command": "ls", "timeout": 100000})[0] == 200
    assert rec.calls[0][2] == shell_routes.MAX_TIMEOUT


@pytest.mark.parametrize("conv", ["", "../a", "a/b", "nope", "a b"])
def test_bad_or_unknown_conversation_is_refused(world: World, dirs: ChatDirs, rec: Recorder, conv: str) -> None:
    status, answer = call(world, dirs, {"command": "ls"}, conv=conv)
    assert 400 <= status < 500 and isinstance(answer["error"], str) and rec.calls == []


def test_fence_unavailable_runs_nothing(world: World, dirs: ChatDirs, rec: Recorder, monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(shell_routes, "fence_available", lambda: False)
    status, answer = call(world, dirs, {"command": "echo hi"})
    assert status == 503 and answer == {"error": UNAVAILABLE} and rec.calls == []


def test_once_must_be_a_folder_the_guard_asked_about(world: World, dirs: ChatDirs, rec: Recorder) -> None:
    other = world.root / "other"
    other.mkdir()
    for once in ([str(other)], [str(world.data)], [str(world.home)], ["relative"], [5], "x"):
        status, _ = call(world, dirs, {"command": f"touch {world.elsewhere}/x", "once": once})
        assert status == 403 or status == 400
    assert rec.calls == []
    status, _ = call(world, dirs, {"command": "echo hi", "once": [str(world.elsewhere)]})  # the command names no such folder
    assert status == 403 and rec.calls == []


def test_once_that_the_guard_asked_about_reaches_the_scope(world: World, dirs: ChatDirs, rec: Recorder) -> None:
    status, _ = call(world, dirs, {"command": f"touch {world.elsewhere}/new.txt", "once": [str(world.elsewhere)]})
    assert status == 200
    assert world.elsewhere.resolve() in rec.calls[0][1].writable


def test_without_once_the_command_runs_and_the_fence_decides(world: World, dirs: ChatDirs, rec: Recorder) -> None:
    assert call(world, dirs, {"command": f"touch {world.elsewhere}/new.txt"})[0] == 200
    assert world.elsewhere.resolve() not in rec.calls[0][1].writable


def test_a_command_the_guard_blocks_is_not_run(world: World, dirs: ChatDirs, rec: Recorder) -> None:
    status, answer = call(world, dirs, {"command": f"cat {world.data}/prefs.json"})
    assert status == 403 and isinstance(answer["error"], str) and rec.calls == []


def test_cwd_in_the_body_is_ignored(world: World, dirs: ChatDirs, rec: Recorder) -> None:
    body: dict[str, object] = {"command": "ls", "cwd": str(world.elsewhere), "folder": str(world.elsewhere), "opened": str(world.elsewhere), "dir": str(world.elsewhere)}
    assert call(world, dirs, body)[0] == 200
    scope = rec.calls[0][1]
    assert scope.cwd == world.work.resolve() and world.elsewhere.resolve() not in scope.writable


def test_the_opened_folder_comes_from_the_store_not_the_page(world: World, dirs: ChatDirs, rec: Recorder) -> None:
    assert call(world, dirs, {"command": "ls"}, opened=world.elsewhere)[0] == 200
    assert rec.calls[0][1].cwd == world.elsewhere.resolve()


def test_an_unsafe_opened_folder_is_never_the_start_or_writable(world: World, dirs: ChatDirs, rec: Recorder) -> None:
    assert call(world, dirs, {"command": "ls"}, opened=world.home)[0] == 200
    scope = rec.calls[0][1]
    assert scope.cwd == world.work.resolve() and world.home.resolve() not in scope.writable


def test_profile_error_from_the_scope_is_caught(world: World, dirs: ChatDirs, rec: Recorder, monkeypatch: pytest.MonkeyPatch) -> None:
    def boom(**_: object) -> FenceScope:
        raise shell_routes.ProfileError("a project folder holds Margin's data folder")

    monkeypatch.setattr(shell_routes, "fence_scope", boom)
    status, answer = call(world, dirs, {"command": "ls"})
    assert status == 400 and "holds Margin's data folder" in str(answer["error"]) and rec.calls == []


def test_log_has_the_program_never_the_command(world: World, dirs: ChatDirs, rec: Recorder, tmp_path: Path) -> None:
    logs = tmp_path / "logs"
    logs.mkdir()
    sourcelog.configure(logs)
    try:
        call(world, dirs, {"command": "FOO=1 /usr/bin/printf SECRET-ARGUMENT-TEXT"})
    finally:
        sourcelog.configure(None)
    text = (logs / "sandbox.log").read_text()
    assert "printf" in text and "SECRET-ARGUMENT-TEXT" not in text and "FOO" not in text


@needs_fence
def test_real_fence_runs_and_refuses_a_write_outside(world: World, dirs: ChatDirs, monkeypatch: pytest.MonkeyPatch) -> None:
    fence_probe.reset_cache()
    status, answer = call(world, dirs, {"command": "echo hi > ok.txt && cat ok.txt"})
    assert status == 200 and answer["exit_code"] == 0 and "hi" in str(answer["output"]) and (world.work / "ok.txt").is_file()
    status, answer = call(world, dirs, {"command": f"echo x > {world.elsewhere}/new.txt"})
    assert status == 200 and answer["fence_refused"] is True and answer["exit_code"] != 0
    assert not (world.elsewhere / "new.txt").exists()


@needs_fence
def test_through_the_real_server(world: World, dirs: ChatDirs, monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(shell_routes, "fence_available", lambda: True)
    server = make_server(Store(":memory:"), 0, {ORIGIN}, chat_dirs=dirs, data_root=world.data, home=world.home)
    threading.Thread(target=server.serve_forever, daemon=True).start()
    base = f"http://127.0.0.1:{server.server_port}"
    try:
        token = json.load(urllib.request.urlopen(urllib.request.Request(base + "/api/ui-token", headers={"Origin": ORIGIN, "Sec-Fetch-Site": "same-origin"})))["token"]

        def post(headers: dict[str, str], body: dict[str, object]) -> tuple[int, dict[str, object]]:
            request = urllib.request.Request(base + "/api/shell/run", json.dumps(body).encode(), {"content-type": "application/json", **headers})
            try:
                with urllib.request.urlopen(request) as response:
                    return response.status, json.loads(response.read())
            except urllib.error.HTTPError as error:
                return error.code, json.loads(error.read())

        assert post({"x-conversation-id": "a"}, {"command": "echo hi"})[0] == 403  # no token
        assert post({"x-margin-ui": "wrong", "x-conversation-id": "a"}, {"command": "echo hi"})[0] == 403
        assert post({"x-margin-ui": token}, {"command": "echo hi"})[0] == 400  # no conversation
        assert post({"x-margin-ui": token, "x-conversation-id": "zzz"}, {"command": "echo hi"})[0] == 404
        status, answer = post({"x-margin-ui": token, "x-conversation-id": "a"}, {"command": "echo hi"})
        assert status == 200 and answer["exit_code"] == 0 and "hi" in str(answer["output"])
    finally:
        server.shutdown()
        server.server_close()


@needs_fence
def test_server_preflight_allows_the_conversation_header_and_ignores_body_cwd(world: World, dirs: ChatDirs, monkeypatch: pytest.MonkeyPatch) -> None:
    rec = Recorder()
    monkeypatch.setattr(shell_routes, "run_fenced", rec)
    monkeypatch.setattr(shell_routes, "fence_available", lambda: True)
    server = make_server(Store(":memory:"), 0, {ORIGIN}, chat_dirs=dirs, data_root=world.data, home=world.home)
    threading.Thread(target=server.serve_forever, daemon=True).start()
    base = f"http://127.0.0.1:{server.server_port}"
    try:
        token = json.load(urllib.request.urlopen(urllib.request.Request(base + "/api/ui-token", headers={"Origin": ORIGIN, "Sec-Fetch-Site": "same-origin"})))["token"]
        pre = urllib.request.Request(base + "/api/shell/run", method="OPTIONS", headers={"Origin": ORIGIN, "Access-Control-Request-Method": "POST", "Access-Control-Request-Headers": "x-conversation-id, x-margin-ui, content-type"})
        with urllib.request.urlopen(pre) as response:
            allowed = [h.strip().lower() for h in response.headers["Access-Control-Allow-Headers"].split(",")]
        assert {"x-conversation-id", "x-margin-ui", "content-type"} <= set(allowed)
        body = {"command": "ls", "cwd": str(world.elsewhere), "opened": str(world.elsewhere), "folder": str(world.elsewhere)}
        request = urllib.request.Request(base + "/api/shell/run", json.dumps(body).encode(), {"content-type": "application/json", "x-margin-ui": token, "x-conversation-id": "a"})
        assert urllib.request.urlopen(request).status == 200
        assert rec.calls[0][1].cwd == world.work.resolve() and world.elsewhere.resolve() not in rec.calls[0][1].writable
    finally:
        server.shutdown()
        server.server_close()


def test_the_time_limits_follow_the_scopes_own_switch(world: World, dirs: ChatDirs, rec: Recorder) -> None:
    """C-422 D9: the route reads the table of the switches the STORE passes in, never anything from the body."""
    from chatstore.local_access import OwnMac

    longer = OwnMac(shell_long_runs=True)
    assert shell_routes.handle({"command": "ls", "timeout": 700}, conv="a", dirs=dirs, data_dir=world.data, home=world.home, opened=None, own_mac=longer)[0] == 200
    assert shell_routes.handle({"command": "ls", "timeout": 700}, conv="a", dirs=dirs, data_dir=world.data, home=world.home, opened=None)[0] == 200
    assert shell_routes.handle({"command": "ls"}, conv="a", dirs=dirs, data_dir=world.data, home=world.home, opened=None, own_mac=longer)[0] == 200
    assert shell_routes.handle({"command": "ls"}, conv="a", dirs=dirs, data_dir=world.data, home=world.home, opened=None)[0] == 200
    assert [call_[2] for call_ in rec.calls] == [700, 600, 600, 120]
    assert shell_routes.handle({"command": "ls", "timeout": 10**6, "own_mac": {"shell_long_runs": True}}, conv="a", dirs=dirs, data_dir=world.data, home=world.home, opened=None)[0] == 200
    assert rec.calls[-1][2] == 600  # a body cannot raise it


def test_the_scope_carries_the_switches_and_ports_the_store_gave(world: World, dirs: ChatDirs, rec: Recorder) -> None:
    from chatstore.local_access import OwnMac

    own = OwnMac(shell_local=True)
    shell_routes.handle({"command": "ls"}, conv="a", dirs=dirs, data_dir=world.data, home=world.home, opened=None, own_mac=own, margin_ports=(8123, 8124))
    assert rec.calls[-1][1].own_mac == own and rec.calls[-1][1].margin_ports == (8123, 8124)
    shell_routes.handle({"command": "ls"}, conv="a", dirs=dirs, data_dir=world.data, home=world.home, opened=None)
    assert rec.calls[-1][1].own_mac == OwnMac() and rec.calls[-1][1].margin_ports == ()
