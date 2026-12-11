"""S9 `fence_stream`: output reaches the caller while the command runs (board C-166 S9, docs/plans/shell-fence.md). Real `sandbox-exec`; skipped only when it is missing."""

from __future__ import annotations

import os
import re
import threading
import time
import tracemalloc
from pathlib import Path

import pytest
from fence_world import World, build_world, command_env, fenced_scope

from chatstore.fence_jobs import RING_BYTES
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


EMITTED = 120_000_000  # bytes `yes | head -c` prints: the one number that does not depend on how fast the machine is
LEFT_OUT = re.compile(r"\n\[\.\.\. (\d+) characters left out \.\.\.\]\n")
NOT_SHOWN = re.compile(r"\n\[\.\.\. (\d+) bytes? of output not shown: [^\n]*\]\n")  # C-291: what the page is told when the ring dropped output


@REAL
def test_yes_stays_flat(world: World) -> None:
    """The page is a reader that can fall behind (the job keeps only its last RING_BYTES), so how many bytes it SEES depends on machine speed (runs 48804880789 and an
    earlier one saw 81.8 MB and 89.5 MB of 120 MB). What does not depend on speed: the store counted every byte (the cut's number), the page saw the start and,
    once the command ended, the end, every byte it did not see is named in a gap marker (C-291), and memory stayed flat."""
    tracemalloc.start()
    try:
        total, named, head, tail, final = 0, 0, "", "", None
        for event in _stream(world, "yes | head -c 120000000", timeout=300):
            if isinstance(event, Chunk) and (gap := NOT_SHOWN.fullmatch(event.text)):
                named += int(gap.group(1))  # a marker is not output: it only says how much the page did not get
            elif isinstance(event, Chunk):
                total += len(event.text)
                head = head or event.text[:200]
                tail = (tail + event.text)[-200:]  # only the end is kept: the test itself must not grow with the output
            else:
                final = event
        peak = tracemalloc.get_traced_memory()[1]
    finally:
        tracemalloc.stop()
    assert final is not None and not final.timed_out, "the command did not finish in time: nothing can be said about its whole output"
    cut = LEFT_OUT.search(final.output)
    assert cut is not None, "the result handed to the model is cut as before"
    shown = final.output[: cut.start()] + final.output[cut.end() :]
    assert int(cut.group(1)) + len(shown) == EMITTED, "the store counted every byte the command printed"
    assert head == "y\ny\n" * 50 and tail == "y\ny\n" * 50, "the page saw the start, and the end once the command was over"
    assert 0 < total <= EMITTED, "the page saw output, never more than was printed"
    assert total + named == EMITTED, "every byte is either shown or named in a gap marker: nothing is lost without a sign"
    assert peak < 40_000_000, f"memory grew with the output ({peak} bytes)"


@REAL
def test_the_page_sees_everything_when_the_output_fits_the_buffer(world: World) -> None:
    """Nothing is dropped when the output fits `RING_BYTES`, however slowly the page reads (a slow reader here only waits)."""
    size = RING_BYTES - 1000
    seen = ""
    for event in _stream(world, f"yes | head -c {size}"):
        if isinstance(event, Chunk):
            time.sleep(0.05)  # a slow page
            seen += event.text
    assert len(seen) == size and seen == "y\n" * (size // 2)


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
