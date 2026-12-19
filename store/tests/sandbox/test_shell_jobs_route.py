"""The background-command routes of the store (board C-166 S10): /api/shell/jobs, scoped to the conversation that started the command."""

from __future__ import annotations

import http.client
import json
import os
import threading
import time
import urllib.request
from collections.abc import Iterator
from pathlib import Path

import pytest
from fence_world import World, build_world

from chatstore import shell_routes
from chatstore.chatdirs import ChatDirs
from chatstore.db import Store
from chatstore.fence_jobs import JOBS
from chatstore.fence_run import SANDBOX_EXEC
from chatstore.server import make_server

needs_fence = pytest.mark.skipif(not os.access(SANDBOX_EXEC, os.X_OK), reason="no sandbox-exec on this machine")
ORIGIN = "http://app.local"


@pytest.fixture
def served(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> Iterator[tuple[World, int, str]]:
    world = build_world(tmp_path)
    (world.data / "workspaces" / "w" / "chats" / "b" / "work").mkdir(parents=True, exist_ok=True)
    dirs = ChatDirs.at(world.data)
    dirs.bind_workspaces(lambda conv: "w" if conv in ("a", "b") else None)
    monkeypatch.setattr(shell_routes, "fence_available", lambda: True)
    server = make_server(Store(":memory:"), 0, {ORIGIN}, chat_dirs=dirs, data_root=world.data, home=world.home)
    threading.Thread(target=server.serve_forever, daemon=True).start()
    port = server.server_port
    token = json.load(urllib.request.urlopen(urllib.request.Request(f"http://127.0.0.1:{port}/api/ui-token", headers={"Origin": ORIGIN, "Sec-Fetch-Site": "same-origin"})))["token"]
    try:
        yield world, port, token
    finally:
        JOBS.stop_all()
        server.shutdown()
        server.server_close()


def _call(port: int, token: str | None, method: str, path: str, conv: str = "a", body: dict[str, object] | None = None) -> tuple[int, dict[str, object]]:
    conn = http.client.HTTPConnection("127.0.0.1", port, timeout=30)
    headers = {"content-type": "application/json", "x-conversation-id": conv}
    if token:
        headers["x-margin-ui"] = token
    conn.request(method, path, json.dumps(body) if body is not None else None, headers)
    response = conn.getresponse()
    data = response.read()
    return response.status, json.loads(data or b"{}")


def _until(check, seconds: float = 8.0) -> bool:  # noqa: ANN001
    end = time.monotonic() + seconds
    while time.monotonic() < end:
        if check():
            return True
        time.sleep(0.1)
    return False


def test_every_job_route_needs_the_page_token(served: tuple[World, int, str]) -> None:
    _, port, _ = served
    for method, path in (("GET", "/api/shell/jobs"), ("GET", "/api/shell/jobs/output?id=1"), ("DELETE", "/api/shell/jobs?id=1"), ("POST", "/api/shell/jobs/detach")):
        assert _call(port, None, method, path, body={} if method == "POST" else None)[0] == 403, path


@needs_fence
def test_start_in_the_background_list_read_and_stop(served: tuple[World, int, str]) -> None:
    _, port, token = served
    start = time.monotonic()
    status, answer = _call(port, token, "POST", "/api/shell/run", body={"command": "echo up; sleep 300", "background": True})
    assert status == 200 and time.monotonic() - start < 5 and isinstance(answer["job"], int)
    job = answer["job"]
    assert "up" in str(answer["output"]), "the first second of output comes back with the start"
    status, listing = _call(port, token, "GET", "/api/shell/jobs")
    tasks = listing["jobs"]
    assert status == 200 and isinstance(tasks, list) and [t["id"] for t in tasks] == [job] and tasks[0]["status"] == "running"
    status, out = _call(port, token, "GET", f"/api/shell/jobs/output?id={job}&from=0")
    assert status == 200 and out["output"] == "up\n" and out["next"] == 3
    status, stopped = _call(port, token, "DELETE", f"/api/shell/jobs?id={job}")
    assert status == 200 and stopped["status"] == "stopped"
    assert _until(lambda: _call(port, token, "GET", "/api/shell/jobs")[1]["jobs"] == [])


@needs_fence
def test_another_conversation_cannot_see_read_detach_or_stop_it(served: tuple[World, int, str]) -> None:
    _, port, token = served
    job = _call(port, token, "POST", "/api/shell/run", body={"command": "echo mine; sleep 300", "background": True})[1]["job"]
    assert _call(port, token, "GET", "/api/shell/jobs", conv="b")[1]["jobs"] == []
    assert _call(port, token, "GET", f"/api/shell/jobs/output?id={job}&from=0", conv="b")[0] == 404
    assert _call(port, token, "DELETE", f"/api/shell/jobs?id={job}", conv="b")[0] == 404
    assert _call(port, token, "POST", "/api/shell/jobs/detach", conv="b", body={"id": job})[0] == 404
    assert [t["id"] for t in _call(port, token, "GET", "/api/shell/jobs")[1]["jobs"]] == [job], "still running for its own chat"


@needs_fence
def test_the_cap_answers_429(served: tuple[World, int, str]) -> None:
    _, port, token = served
    answers = [_call(port, token, "POST", "/api/shell/run", body={"command": "sleep 300", "background": True})[0] for _ in range(6)]
    assert answers.count(200) == 4 and answers[-1] == 429


@needs_fence
def test_a_background_start_runs_the_same_checks_as_a_run(served: tuple[World, int, str]) -> None:
    world, port, token = served
    assert _call(port, token, "POST", "/api/shell/run", body={"command": f"cat {world.data}/prefs.json", "background": True})[0] == 403
    assert _call(port, token, "POST", "/api/shell/run", conv="zzz", body={"command": "sleep 1", "background": True})[0] == 404
    assert _call(port, token, "GET", "/api/shell/jobs")[1]["jobs"] == []


@needs_fence
def test_move_a_streaming_command_to_the_background(served: tuple[World, int, str]) -> None:
    _, port, token = served
    conn = http.client.HTTPConnection("127.0.0.1", port, timeout=30)
    conn.request("POST", "/api/shell/stream", json.dumps({"command": "echo first; sleep 300"}), {"content-type": "application/json", "x-conversation-id": "a", "x-margin-ui": token})
    response = conn.getresponse()
    job = json.loads(response.readline())["job"]
    assert json.loads(response.readline())["text"] == "first\n"
    assert _call(port, token, "POST", "/api/shell/jobs/detach", body={"id": job})[0] == 200
    last = [json.loads(line) for line in response.read().splitlines() if line.strip()][-1]["done"]
    assert last["detached"] is True and last["job"] == job and last["output"] == "first\n"
    assert [t["id"] for t in _call(port, token, "GET", "/api/shell/jobs")[1]["jobs"]] == [job], "it kept running"
    response.close()
    conn.close()
    time.sleep(1)
    assert [t["id"] for t in _call(port, token, "GET", "/api/shell/jobs")[1]["jobs"]] == [job], "closing the stream after the move does not stop it"


@needs_fence
def test_stop_on_a_foreground_command_still_kills_it(served: tuple[World, int, str]) -> None:
    _, port, token = served
    conn = http.client.HTTPConnection("127.0.0.1", port, timeout=30)
    conn.request("POST", "/api/shell/stream", json.dumps({"command": "sleep 300 & echo $!; sleep 300"}), {"content-type": "application/json", "x-conversation-id": "a", "x-margin-ui": token})
    response = conn.getresponse()
    json.loads(response.readline())  # the job line
    pid = int(json.loads(response.readline())["text"].split()[0])
    response.close()
    conn.close()
    def gone() -> bool:
        try:
            os.kill(pid, 0)
        except ProcessLookupError:
            return True
        return False

    assert _until(gone, 10), "Stop left the command running"
