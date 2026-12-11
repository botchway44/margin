"""S9 `fence_stream`: output reaches the caller while the command runs (board C-166 S9, docs/plans/shell-fence.md). Real `sandbox-exec`; skipped only when it is missing."""

from __future__ import annotations

import os
import threading
import time
import tracemalloc
from pathlib import Path

import pytest
from fence_world import World, build_world, command_env, fenced_scope

from chatstore.fence_run import SANDBOX_EXEC, ShellResult
from chatstore.fence_stream import Chunk, stream_fenced

REAL = pytest.mark.skipif(not os.access(SANDBOX_EXEC, os.X_OK), reason="sandbox-exec is missing")


@pytest.fixture
def world(tmp_path: Path) -> World:
    return build_world(tmp_path)


def _stream(world: World, command: str, *, timeout: int = 20, stop: threading.Event | None = None):  # noqa: ANN202
    return stream_fenced(command, fenced_scope(world), timeout=timeout, env=command_env(world), stop=stop)


def _dead(pid: int, wait: float = 6.0) -> bool:
    end = time.monotonic() + wait
    while time.monotonic() < end:
        try:
            os.kill(pid, 0)
        except ProcessLookupError:
            return True
        time.sleep(0.1)
    return False


@REAL
def test_output_arrives_before_the_command_ends_and_in_order(world: World) -> None:
    start = time.monotonic()
    seen: list[tuple[float, str]] = []
    final: ShellResult | None = None
    for event in _stream(world, "echo one; sleep 1.5; echo two"):
        if isinstance(event, Chunk):
            seen.append((time.monotonic() - start, event.text))
        else:
            final = event
    assert final is not None and final.exit_code == 0 and not final.timed_out
    joined = "".join(text for _, text in seen)
    assert joined == "one\ntwo\n" == final.output
    assert seen[0][1].startswith("one") and seen[0][0] < 1.0, "the first line has to arrive while the command still sleeps"
    assert seen[-1][0] >= 1.4


@REAL
def test_the_last_event_is_the_result_with_the_exit_code(world: World) -> None:
    events = list(_stream(world, "echo x; exit 4"))
    assert isinstance(events[-1], ShellResult) and events[-1].exit_code == 4
    assert all(isinstance(event, Chunk) for event in events[:-1])


@REAL
def test_a_character_split_across_two_reads_comes_out_whole(world: World) -> None:
    events = list(_stream(world, r"printf '\xc3'; sleep 0.4; printf '\xa9'"))
    assert "".join(e.text for e in events if isinstance(e, Chunk)) == "é"


@REAL
def test_yes_stays_flat(world: World) -> None:
    tracemalloc.start()
    try:
        total, final = 0, None
        for event in _stream(world, "yes | head -c 120000000", timeout=60):
            if isinstance(event, Chunk):
                total += len(event.text)
            else:
                final = event
        peak = tracemalloc.get_traced_memory()[1]
    finally:
        tracemalloc.stop()
    assert total >= 100_000_000, "the page still sees everything that was printed"
    assert final is not None and "characters left out" in final.output, "the result handed to the model is cut as before"
    assert peak < 40_000_000, f"memory grew with the output ({peak} bytes)"


@REAL
def test_stop_kills_the_whole_process_group(world: World) -> None:
    stop = threading.Event()
    pid = 0
    final: ShellResult | None = None
    start = time.monotonic()
    for event in _stream(world, "sleep 300 & echo $!; sleep 300", timeout=120, stop=stop):
        if isinstance(event, Chunk) and not pid:
            pid = int(event.text.split()[0])
            stop.set()
        elif isinstance(event, ShellResult):
            final = event
    assert pid and final is not None and final.exit_code is None
    assert time.monotonic() - start < 10
    assert _dead(pid), "Stop left the command's child running"


@REAL
def test_timeout_still_kills_the_group_and_reports_timed_out(world: World) -> None:
    pid = 0
    final: ShellResult | None = None
    start = time.monotonic()
    for event in _stream(world, "sleep 300 & echo $!; wait", timeout=2):
        if isinstance(event, Chunk) and not pid:
            pid = int(event.text.split()[0])
        elif isinstance(event, ShellResult):
            final = event
    assert final is not None and final.timed_out and final.exit_code is None and time.monotonic() - start < 12
    assert _dead(pid)


@REAL
def test_nothing_runs_without_the_sandbox(world: World, tmp_path: Path) -> None:
    events = list(stream_fenced("echo hi > ran.txt", fenced_scope(world), timeout=5, env=command_env(world), sandbox_exec=str(tmp_path / "nope")))
    assert len(events) == 1 and isinstance(events[0], ShellResult) and "not run" in events[0].output
    assert not (world.work / "ran.txt").exists()
