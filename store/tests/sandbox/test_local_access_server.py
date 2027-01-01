"""C-422 Slice 1 through the real server: the shell route hands the fence the switches and ports the STORE read (never the page's), a saved flip is live on the next call,
and the mirror is written at start and after the save."""

from __future__ import annotations

import json
import threading
import urllib.request
from pathlib import Path

import pytest
from fence_world import World, build_world

from chatstore import shell_routes
from chatstore.chatdirs import ChatDirs
from chatstore.db import Store
from chatstore.fence_run import ShellResult
from chatstore.fence_scope import FenceScope
from chatstore.local_access import CONFIG_KEY, OwnMac
from chatstore.prefs import Prefs
from chatstore.server import make_server

ORIGIN = "http://app.local"


def test_a_saved_flip_reaches_the_next_shell_command_and_the_mirror(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    world: World = build_world(tmp_path)
    dirs = ChatDirs.at(world.data)
    dirs.bind_workspaces(lambda conv: "w" if conv == "a" else None)
    seen: list[FenceScope] = []

    def fake_run(command: str, scope: FenceScope, **_: object) -> ShellResult:
        seen.append(scope)
        return ShellResult(0, "ok", False, False, 0.0)

    monkeypatch.setattr(shell_routes, "run_fenced", fake_run)
    monkeypatch.setattr(shell_routes, "fence_available", lambda: True)
    server = make_server(Store(":memory:"), 0, {ORIGIN}, chat_dirs=dirs, data_root=world.data, home=world.home, prefs=Prefs(tmp_path / "prefs.json"))
    threading.Thread(target=server.serve_forever, daemon=True).start()
    base = f"http://127.0.0.1:{server.server_port}"
    state = world.data / "local-access" / "state.json"
    try:
        assert json.loads(state.read_text())["switches"] == OwnMac().as_json(), "written at start: a new install has every switch off (C-510)"
        token = json.load(urllib.request.urlopen(urllib.request.Request(base + "/api/ui-token", headers={"Origin": ORIGIN, "Sec-Fetch-Site": "same-origin"})))["token"]

        def shell(body: dict[str, object]) -> None:
            request = urllib.request.Request(base + "/api/shell/run", json.dumps(body).encode(), {"content-type": "application/json", "x-margin-ui": token, "x-conversation-id": "a"})
            urllib.request.urlopen(request).read()

        shell({"command": "echo 1", "own_mac": {"shell_local": True}, "margin_ports": []})  # the body cannot say what is on
        assert seen[-1].own_mac.shell_local is False and {6026, 8123, 8124} <= set(seen[-1].margin_ports)
        turn_on = {"key": CONFIG_KEY, "value": json.dumps({"ownMacShellLocal": True, "ownMacShellSockets": True})}  # the owner turns two on in settings
        urllib.request.urlopen(urllib.request.Request(base + "/api/prefs", json.dumps(turn_on).encode(), {"content-type": "application/json"})).read()
        shell({"command": "echo 1b"})
        assert seen[-1].own_mac.shell_local is True and seen[-1].own_mac.shell_sockets is True and seen[-1].own_mac.shell_launch is False
        save = {"key": CONFIG_KEY, "value": json.dumps({"ownMacShellLocal": False, "ownMacShellLongRuns": False, "ownMacShellSockets": True})}
        urllib.request.urlopen(urllib.request.Request(base + "/api/prefs", json.dumps(save).encode(), {"content-type": "application/json"})).read()
        shell({"command": "echo 2"})
        assert seen[-1].own_mac.shell_local is False and seen[-1].own_mac.shell_long_runs is False and seen[-1].own_mac.shell_sockets is True
        assert json.loads(state.read_text())["switches"]["shell_local"] is False, "rewritten after the save"
    finally:
        server.shutdown()
        server.server_close()
