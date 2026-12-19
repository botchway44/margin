"""run_fenced keeps memory flat however much a command prints (board C-166 S4 follow-up): only the head and the tail are kept while it streams."""

from __future__ import annotations

import tracemalloc
from pathlib import Path

import pytest
from fence_world import World, build_world, command_env, fenced_scope

from chatstore.fence_run import ShellResult, run_fenced
from chatstore.sandbox import MAX_OUTPUT_CHARS

REAL = pytest.mark.skipif(not Path("/usr/bin/sandbox-exec").exists(), reason="sandbox-exec is missing")
BOUND = 50_000_000  # bytes of Python memory at the peak (the command prints 200 MB)


@pytest.fixture
def world(tmp_path: Path) -> World:
    return build_world(tmp_path)


def _measured(world: World, command: str, timeout: int) -> tuple[ShellResult, int]:
    tracemalloc.start()
    try:
        tracemalloc.reset_peak()
        result = run_fenced(command, fenced_scope(world), timeout=timeout, env=command_env(world))
        return result, tracemalloc.get_traced_memory()[1]
    finally:
        tracemalloc.stop()


@REAL
def test_200_mb_of_output_is_cut_and_memory_stays_flat(world: World) -> None:
    res, peak = _measured(world, "yes | head -c 200000000", 60)
    assert res.exit_code == 0 and not res.timed_out
    assert "characters left out" in res.output and len(res.output) < MAX_OUTPUT_CHARS + 200
    assert peak < BOUND, peak


@REAL
def test_endless_output_times_out_with_flat_memory(world: World) -> None:
    res, peak = _measured(world, "yes", 3)
    assert res.timed_out and res.exit_code is None and res.seconds < 12
    assert "characters left out" in res.output
    assert peak < BOUND, peak


@REAL
def test_the_head_and_the_tail_are_kept(world: World) -> None:
    res, _ = _measured(world, "echo FIRST-LINE; yes filler | head -c 3000000; echo LAST-LINE", 30)
    assert res.output.startswith("FIRST-LINE") and res.output.rstrip().endswith("LAST-LINE")


@REAL
def test_small_output_and_interleaving_are_unchanged(world: World) -> None:
    res, _ = _measured(world, "echo one; echo two 1>&2; echo three", 20)
    assert res.output == "one\ntwo\nthree\n" and res.exit_code == 0
