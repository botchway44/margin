"""C-184 and S10: a request marked `x-margin-access: read` is refused on DELETE and on every shell route (run, stream, jobs list, output, stop, detach).
Each has a positive control: the same request without the mark is not refused by the read channel."""

from __future__ import annotations

import http.client
import json
import threading
import urllib.request
from collections.abc import Iterator
from pathlib import Path

import pytest
from fence_world import World, build_world

from chatstore import shell_routes
from chatstore.chatdirs import ChatDirs
from chatstore.db import Store
from chatstore.read_channel import REFUSED_TEXT
from chatstore.server import make_server

ORIGIN = "http://app.local"
MARK = {"x-margin-access": "read"}

# (method, path, body): every route of the shell family
SHELL_ROUTES: list[tuple[str, str, dict[str, object] | None]] = [
    ("DELETE", "/api/shell/jobs?id=999", None),
    ("GET", "/api/shell/jobs", None),
    ("GET", "/api/shell/mode", None),
    ("GET", "/api/shell/jobs/output?id=999&from=0", None),
    ("POST", "/api/shell/jobs/detach", {"id": 999}),
    ("POST", "/api/shell/stream", {"command": "echo hi"}),
    ("POST", "/api/shell/run", {"command": "echo hi"}),
]


@pytest.fixture
def served(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> Iterator[tuple[int, str]]:
    world: World = build_world(tmp_path)
    dirs = ChatDirs.at(world.data)
    dirs.bind_workspaces(lambda conv: "w" if conv == "a" else None)
    monkeypatch.setattr(shell_routes, "fence_available", lambda: False)  # nothing here may start a command
    server = make_server(Store(":memory:"), 0, {ORIGIN}, chat_dirs=dirs, data_root=world.data, home=world.home)
    threading.Thread(target=server.serve_forever, daemon=True).start()
    port = server.server_port
    token = json.load(urllib.request.urlopen(urllib.request.Request(f"http://127.0.0.1:{port}/api/ui-token", headers={"Origin": ORIGIN, "Sec-Fetch-Site": "same-origin"})))["token"]
    try:
        yield port, token
    finally:
        server.shutdown()
        server.server_close()


def _call(port: int, token: str, method: str, path: str, body: dict[str, object] | None, marked: bool) -> tuple[int, str]:
    conn = http.client.HTTPConnection("127.0.0.1", port, timeout=30)
    headers = {"x-margin-ui": token, "x-conversation-id": "a", **(MARK if marked else {})}
    payload = None
    if body is not None:
        payload = json.dumps(body)
        headers["content-type"] = "application/json"
    conn.request(method, path, payload, headers)
    response = conn.getresponse()
    text = response.read().decode()
    conn.close()
    return response.status, text


@pytest.mark.parametrize(("method", "path", "body"), SHELL_ROUTES)
def test_the_read_channel_is_refused_on_every_shell_route(served: tuple[int, str], method: str, path: str, body: dict[str, object] | None) -> None:
    port, token = served
    status, text = _call(port, token, method, path, body, marked=True)
    assert status == 403 and REFUSED_TEXT in text, f"{method} {path} was not refused on the read channel: {status} {text}"
    status, text = _call(port, token, method, path, body, marked=False)
    assert REFUSED_TEXT not in text, f"positive control: {method} {path} without the mark must reach its own handler: {status} {text}"
    assert status != 403 or "read-only" not in text


def test_a_marked_delete_of_any_path_is_refused(served: tuple[int, str]) -> None:
    port, token = served
    for path in ("/api/conversations/c1", "/api/anything", "/api/shell/jobs?id=1"):
        status, text = _call(port, token, "DELETE", path, None, marked=True)
        assert status == 403 and REFUSED_TEXT in text, path
