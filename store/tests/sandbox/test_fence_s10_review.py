"""Review fixes for S4, S9 and S10 (board C-166, C-273, docs/plans/shell-fence.md): a setsid child dies with its command, finished jobs are bounded and expire,
a stream ends when its worker fails or its reader never reads. Real `sandbox-exec`; skipped only when it is missing."""

from __future__ import annotations

import http.client
import json
import os
import socket
import threading
import time
import tracemalloc
import urllib.request
from collections.abc import Callable, Iterator
from pathlib import Path

import pytest
from fence_world import World, build_world, command_env, fenced_scope

from chatstore import fence_jobs, shell_routes
from chatstore.chatdirs import ChatDirs
from chatstore.db import Store
from chatstore.fence_jobs import Job, JobManager
from chatstore.fence_run import SANDBOX_EXEC, ShellResult, run_fenced
from chatstore.fence_stream import Chunk, follow
from chatstore.server import make_server

REAL = pytest.mark.skipif(not os.access(SANDBOX_EXEC, os.X_OK), reason="sandbox-exec is missing")
ORIGIN = "http://app.local"
SETSID = "perl -e 'use POSIX; setsid(); exec \"sleep\",\"777\"' & echo $!; wait"  # a child that leaves the process group (and the session)


@pytest.fixture
def world(tmp_path: Path) -> World:
    return build_world(tmp_path)


def _until(check: Callable[[], bool], seconds: float = 10.0) -> bool:
    end = time.monotonic() + seconds
    while time.monotonic() < end:
        if check():
            return True
        time.sleep(0.05)
    return False


def _alive(pid: int) -> bool:
    try:
        os.kill(pid, 0)
    except ProcessLookupError:
        return False
    return True


def _reap(pid: int) -> None:
    try:
        os.kill(pid, 9)
    except ProcessLookupError:
        pass


# A. Stop and timeout end everything the command started, even a child that called setsid().


@REAL
def test_a_setsid_child_dies_when_the_command_is_stopped(world: World) -> None:
    pids: list[int] = []
    stop = threading.Event()
    worker = threading.Thread(target=lambda: run_fenced(SETSID, fenced_scope(world), timeout=60, env=command_env(world), stop=stop,
                                                        on_chunk=lambda data: pids.extend(int(w) for w in data.split() if w.isdigit())), daemon=True)
    worker.start()
    assert _until(lambda: bool(pids)), "the command printed its child's pid"
    pid = pids[0]
    try:
        assert os.getsid(pid) != os.getsid(os.getpid()) and _alive(pid), "positive control: the child is running, in a session of its own, before Stop"
        stop.set()
        worker.join(15)
        assert not worker.is_alive() and _until(lambda: not _alive(pid)), "Stop left the setsid child running"
    finally:
        _reap(pid)


@REAL
def test_a_setsid_child_dies_when_the_command_times_out(world: World) -> None:
    out = run_fenced(SETSID, fenced_scope(world), timeout=2, env=command_env(world))
    pid = int(out.output.split()[0])
    try:
        assert out.timed_out and _until(lambda: not _alive(pid)), "the time limit left the setsid child running"
    finally:
        _reap(pid)


# B and C. Finished jobs are bounded in number and bytes, and they expire (an injectable clock).


class Clock:
    def __init__(self) -> None:
        self.now = 1000.0

    def __call__(self) -> float:
        return self.now


def _finished(manager: JobManager, clock: Clock, job_id: int, size: int, conv: str = "a") -> Job:
    job = Job(job_id, conv, "x", "/", False, clock=clock)
    job.feed(b"x" * size)
    job.finish(ShellResult(0, "", False, False, 0.0))
    manager._jobs[job_id] = job
    return job


def test_finished_jobs_are_capped_in_number_oldest_first() -> None:
    clock = Clock()
    manager = JobManager(max_finished=5, clock=clock)
    for index in range(1, 21):
        clock.now += 1
        _finished(manager, clock, index, 10)
    assert manager.get("a", 20) is not None and len(manager._jobs) == 5
    assert sorted(manager._jobs) == [16, 17, 18, 19, 20], "the oldest went first"


def test_finished_jobs_are_capped_in_bytes_oldest_first() -> None:
    clock = Clock()
    manager = JobManager(max_finished=1000, max_finished_bytes=5000, clock=clock)
    for index in range(1, 31):
        clock.now += 1
        _finished(manager, clock, index, 1000)
    manager.get("a", 30)
    assert sum(job.size for job in manager._jobs.values()) <= 5000 and manager.get("a", 30) is not None and manager.get("a", 1) is None


def test_running_jobs_are_never_dropped_by_the_caps() -> None:
    clock = Clock()
    manager = JobManager(max_finished=1, clock=clock)
    live = Job(99, "a", "x", "/", True, clock=clock)
    manager._jobs[99] = live
    for index in range(1, 6):
        clock.now += 1
        _finished(manager, clock, index, 10)
    assert manager.get("a", 99) is live and len(manager._jobs) == 2


@REAL
def test_a_finished_job_is_cleaned_up_without_anyone_asking(world: World) -> None:
    manager = JobManager(max_finished=2, per_conversation=4)
    try:
        for _ in range(5):
            started = manager.start("a", "echo hi", fenced_scope(world), timeout=30, background=True, env=command_env(world))
            assert started is not None and _until(lambda: started is not None and started.finished)
        assert _until(lambda: len(manager._jobs) <= 2), "cleanup runs when a job ends, not only when the store is asked"
    finally:
        manager.stop_all()


def test_a_finished_job_disappears_after_its_time() -> None:
    clock = Clock()
    manager = JobManager(clock=clock)
    job = _finished(manager, clock, 1, 10)
    clock.now += fence_jobs.KEEP_FINISHED - 1
    assert manager.get("a", 1) is job and not job.expired(), "still readable just before its time"
    clock.now += 2
    assert job.expired() and manager.get("a", 1) is None and manager._jobs == {}


# E3. A worker that fails must not hang the stream; a trailing half character is flushed.


@REAL
def test_a_trailing_half_character_is_flushed_at_the_end(world: World) -> None:
    manager = JobManager()
    try:
        job = manager.start("a", r"printf 'a\xc3'", fenced_scope(world), timeout=30, background=False, env=command_env(world))
        assert job is not None
        text = "".join(event.text for event in follow(job) if isinstance(event, Chunk))
        assert text == "a�", "the cut character comes out as the replacement character, as the result's own text does"
    finally:
        manager.stop_all()


def test_a_worker_that_raises_ends_the_job_instead_of_hanging(world: World, monkeypatch: pytest.MonkeyPatch) -> None:
    def boom(*args: object, **kwargs: object) -> ShellResult:
        raise RuntimeError("worker broke")

    monkeypatch.setattr(fence_jobs, "run_fenced", boom)
    manager = JobManager()
    job = manager.start("a", "echo hi", fenced_scope(world), timeout=30, background=False)
    assert job is not None and _until(lambda: job.finished, 5), "the job never ended"
    assert job.result is not None and job.result.exit_code is None and job.result.fence_refused
    events = list(follow(job))
    assert isinstance(events[-1], ShellResult), "the stream ends with a result"


# E4. A slow consumer costs bounded memory.


@REAL
def test_a_slow_consumer_does_not_grow_memory(world: World) -> None:
    manager = JobManager()
    tracemalloc.start()
    try:
        job = manager.start("a", "yes | head -c 20000000", fenced_scope(world), timeout=60, background=False, env=command_env(world))
        assert job is not None
        seen = 0
        for event in follow(job):
            if isinstance(event, Chunk):
                seen += 1
                time.sleep(0.05)  # a reader far slower than the command
        peak = tracemalloc.get_traced_memory()[1]
    finally:
        tracemalloc.stop()
        manager.stop_all()
    assert seen > 0 and peak < 40_000_000, f"memory grew to {peak} bytes behind a slow reader"


# The stream route: refusals, and a reader that never reads.


@pytest.fixture
def served(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> Iterator[tuple[World, int, str]]:
    built = build_world(tmp_path)
    dirs = ChatDirs.at(built.data)
    dirs.bind_workspaces(lambda conv: "w" if conv == "a" else None)
    monkeypatch.setattr(shell_routes, "fence_available", lambda: True)
    server = make_server(Store(":memory:"), 0, {ORIGIN}, chat_dirs=dirs, data_root=built.data, home=built.home)
    threading.Thread(target=server.serve_forever, daemon=True).start()
    port = server.server_port
    token = json.load(urllib.request.urlopen(urllib.request.Request(f"http://127.0.0.1:{port}/api/ui-token", headers={"Origin": ORIGIN, "Sec-Fetch-Site": "same-origin"})))["token"]
    try:
        yield built, port, token
    finally:
        server.shutdown()
        server.server_close()


def _post(port: int, token: str, body: dict[str, object]) -> http.client.HTTPResponse:
    conn = http.client.HTTPConnection("127.0.0.1", port, timeout=30)
    conn.request("POST", "/api/shell/stream", json.dumps(body), {"content-type": "application/json", "x-conversation-id": "a", "x-margin-ui": token})
    return conn.getresponse()


def test_the_stream_is_off_when_the_fence_is_unavailable(served: tuple[World, int, str], monkeypatch: pytest.MonkeyPatch) -> None:
    _, port, token = served
    monkeypatch.setattr(shell_routes, "fence_available", lambda: False)
    response = _post(port, token, {"command": "echo hi"})
    assert response.status == 503 and "not available" in json.loads(response.read())["error"]


def test_the_stream_refuses_a_once_folder_that_was_not_asked_about(served: tuple[World, int, str]) -> None:
    world, port, token = served
    assert _post(port, token, {"command": "echo hi", "once": [str(world.elsewhere)]}).status == 403
    assert _post(port, token, {"command": "echo hi", "once": "nope"}).status == 400
    assert _post(port, token, {"command": "echo hi", "once": ["relative"]}).status == 400


@REAL
def test_a_client_that_never_reads_cannot_hold_the_command_forever(served: tuple[World, int, str], monkeypatch: pytest.MonkeyPatch) -> None:
    _, port, token = served
    monkeypatch.setattr(shell_routes, "SEND_TIMEOUT", 1.0)
    before = set(fence_jobs.JOBS._jobs)
    sock = socket.socket()
    sock.setsockopt(socket.SOL_SOCKET, socket.SO_RCVBUF, 4096)
    sock.connect(("127.0.0.1", port))
    body = json.dumps({"command": "yes"})
    sock.sendall((f"POST /api/shell/stream HTTP/1.1\r\nHost: 127.0.0.1:{port}\r\ncontent-type: application/json\r\nx-conversation-id: a\r\nx-margin-ui: {token}\r\ncontent-length: {len(body)}\r\n\r\n{body}").encode())
    job: Job | None = None
    try:
        assert _until(lambda: bool(set(fence_jobs.JOBS._jobs) - before), 10), sock.recv(300)
        job = fence_jobs.JOBS._jobs[(set(fence_jobs.JOBS._jobs) - before).pop()]
        assert _until(lambda: job.finished, 20), "the request thread stayed blocked on a client that never reads (no send timeout)"
        assert job.status == "stopped"
    finally:
        sock.close()
        if job is not None:
            job.stop_event.set()
