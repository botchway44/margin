"""POST /api/shell/stream (board C-166 S9): the same checks as /api/shell/run, then the output as it comes (one JSON object per line, the last one `done`)."""

from __future__ import annotations

import http.client
import json
import os
import threading
import time
import urllib.request
from pathlib import Path

import pytest
from fence_world import World, build_world

from chatstore import shell_routes
from chatstore.chatdirs import ChatDirs
from chatstore.db import Store
from chatstore.fence_run import SANDBOX_EXEC
from chatstore.server import make_server

needs_fence = pytest.mark.skipif(not os.access(SANDBOX_EXEC, os.X_OK), reason="no sandbox-exec on this machine")
ORIGIN = "http://app.local"


@pytest.fixture
def served(tmp_path: Path, monkeypatch: pytest.MonkeyPatch):  # noqa: ANN201
    world: World = build_world(tmp_path)
    dirs = ChatDirs.at(world.data)
    dirs.bind_workspaces(lambda conv: "w" if conv == "a" else None)
    monkeypatch.setattr(shell_routes, "fence_available", lambda: True)
    server = make_server(Store(":memory:"), 0, {ORIGIN}, chat_dirs=dirs, data_root=world.data, home=world.home)
    threading.Thread(target=server.serve_forever, daemon=True).start()
    port = server.server_port
    token = json.load(urllib.request.urlopen(urllib.request.Request(f"http://127.0.0.1:{port}/api/ui-token", headers={"Origin": ORIGIN, "Sec-Fetch-Site": "same-origin"})))["token"]
    try:
        yield world, port, token
    finally:
        server.shutdown()
        server.server_close()


def _post(port: int, token: str | None, conv: str, body: dict[str, object]) -> http.client.HTTPResponse:
    conn = http.client.HTTPConnection("127.0.0.1", port, timeout=30)
    headers = {"content-type": "application/json", "x-conversation-id": conv}
    if token:
        headers["x-margin-ui"] = token
    conn.request("POST", "/api/shell/stream", json.dumps(body), headers)
    return conn.getresponse()


def test_the_checks_are_the_runs(served: tuple[World, int, str]) -> None:
    _, port, token = served
    assert _post(port, None, "a", {"command": "echo hi"}).status == 403
    assert _post(port, token, "zzz", {"command": "echo hi"}).status == 404
    assert _post(port, token, "a", {"command": ""}).status == 400
    assert _post(port, token, "", {"command": "echo hi"}).status == 400


def test_a_blocked_command_is_refused_before_any_stream(served: tuple[World, int, str]) -> None:
    world, port, token = served
    response = _post(port, token, "a", {"command": f"cat {world.data}/prefs.json"})
    assert response.status == 403 and response.getheader("content-type", "").startswith("application/json")


@needs_fence
def test_lines_arrive_while_the_command_runs_and_the_last_is_done(served: tuple[World, int, str]) -> None:
    _, port, token = served
    start = time.monotonic()
    response = _post(port, token, "a", {"command": "echo one; sleep 1.5; echo two"})
    assert response.status == 200 and "ndjson" in response.getheader("content-type", "")
    assert isinstance(json.loads(response.readline())["job"], int), "the first line names the job (so the page can move it to the background)"
    first = json.loads(response.readline())
    assert first["text"].startswith("one") and time.monotonic() - start < 1.2
    rest = [json.loads(line) for line in response.read().splitlines() if line.strip()]
    done = rest[-1]["done"]
    assert done["exit_code"] == 0 and done["output"] == "one\ntwo\n" and done["timed_out"] is False


@needs_fence
def test_the_page_leaving_kills_the_command(served: tuple[World, int, str]) -> None:
    world, port, token = served
    conn = http.client.HTTPConnection("127.0.0.1", port, timeout=30)
    conn.request("POST", "/api/shell/stream", json.dumps({"command": "sleep 300 & echo $!; echo go; sleep 300"}),
                 {"content-type": "application/json", "x-conversation-id": "a", "x-margin-ui": token})
    response = conn.getresponse()
    json.loads(response.readline())  # the job line
    pid = int(json.loads(response.readline())["text"].split()[0])
    response.close()
    conn.close()  # what Stop does: the page aborts its request
    end = time.monotonic() + 10
    while time.monotonic() < end:
        try:
            os.kill(pid, 0)
        except ProcessLookupError:
            return
        time.sleep(0.2)
    os.kill(pid, 9)
    pytest.fail("Stop did not stop the command: it ran on after the page left")
