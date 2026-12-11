"""S10 `fence_jobs`: background commands for the fenced shell (board C-166 S10, docs/plans/shell-fence.md). Real `sandbox-exec`; skipped only when it is missing."""

from __future__ import annotations

import os
import time
import tracemalloc
from collections.abc import Iterator
from pathlib import Path

import pytest
from fence_world import World, build_world, command_env, fenced_scope

from chatstore.fence_jobs import RING_BYTES, JobManager
from chatstore.fence_run import SANDBOX_EXEC

REAL = pytest.mark.skipif(not os.access(SANDBOX_EXEC, os.X_OK), reason="sandbox-exec is missing")


@pytest.fixture
def world(tmp_path: Path) -> World:
    return build_world(tmp_path)


@pytest.fixture
def jobs() -> Iterator[JobManager]:
    manager = JobManager(max_running=3, per_conversation=2)
    yield manager
    manager.stop_all()


def _start(manager: JobManager, world: World, command: str, conv: str = "a", *, background: bool = True, timeout: int = 60):  # noqa: ANN202
    return manager.start(conv, command, fenced_scope(world), timeout=timeout, background=background, env=command_env(world))


def _until(check, seconds: float = 8.0) -> bool:  # noqa: ANN001
    end = time.monotonic() + seconds
    while time.monotonic() < end:
        if check():
            return True
        time.sleep(0.05)
    return False


def _dead(pid: int) -> bool:
    def gone() -> bool:
        try:
            os.kill(pid, 0)
        except ProcessLookupError:
            return True
        return False

    return _until(gone, 8)


@REAL
def test_start_returns_at_once_and_output_is_read_by_offset(world: World, jobs: JobManager) -> None:
    start = time.monotonic()
    job = _start(jobs, world, "echo one; sleep 1; echo two")
    assert job is not None and time.monotonic() - start < 0.5, "starting must not wait for the command"
    assert _until(lambda: job.read(0)[0].startswith("one"))
    text, nxt, skipped = job.read(0)
    assert skipped == 0 and nxt == len(text.encode())
    assert _until(lambda: job.finished)
    assert job.read(nxt)[0] == "two\n" and job.result is not None and job.result.exit_code == 0


@REAL
def test_the_list_shows_running_background_jobs_only(world: World, jobs: JobManager) -> None:
    quick = _start(jobs, world, "echo hi")
    assert quick and _until(lambda: quick.finished)
    slow = _start(jobs, world, "sleep 30")
    foreground = _start(jobs, world, "sleep 30", background=False)
    assert slow and foreground
    assert [job.id for job in jobs.running("a")] == [slow.id]


@REAL
def test_caps_per_conversation_and_in_all(world: World, jobs: JobManager) -> None:
    assert _start(jobs, world, "sleep 30") and _start(jobs, world, "sleep 30")
    assert _start(jobs, world, "sleep 30") is None, "a third in one chat is refused"
    assert _start(jobs, world, "sleep 30", conv="b")
    assert _start(jobs, world, "sleep 30", conv="c") is None, "the machine-wide cap is 3 in this test"


@REAL
def test_a_job_belongs_to_the_conversation_that_started_it(world: World, jobs: JobManager) -> None:
    job = _start(jobs, world, "echo secret-of-a; sleep 30")
    assert job is not None and _until(lambda: "secret" in job.read(0)[0])
    assert jobs.get("b", job.id) is None and jobs.running("b") == []
    assert jobs.stop("b", job.id) is False and jobs.detach("b", job.id) is False
    assert jobs.get("a", job.id) is job and not job.finished, "the other chat's attempts changed nothing"


@REAL
def test_stop_kills_the_whole_process_group_and_cleans_up(world: World, jobs: JobManager) -> None:
    job = _start(jobs, world, "sleep 300 & echo $! ; echo $TMPDIR; sleep 300")
    assert job is not None and _until(lambda: job.read(0)[0].count("\n") >= 2)
    pid, scratch = job.read(0)[0].split("\n")[:2]
    assert Path(scratch).is_dir()
    assert jobs.stop("a", job.id)
    assert _until(lambda: job.finished) and _dead(int(pid))
    assert not Path(scratch).exists(), "the scratch folder is removed"
    assert job.status == "stopped"


@REAL
def test_stop_all_is_what_runs_when_the_store_exits(world: World, jobs: JobManager) -> None:
    started = [_start(jobs, world, "sleep 300 & echo $!; wait", conv=c) for c in ("a", "b")]
    assert all(started) and _until(lambda: all("\n" in j.read(0)[0] for j in started if j))
    pids = [int(j.read(0)[0].split()[0]) for j in started if j]
    jobs.stop_all()
    assert all(_dead(pid) for pid in pids)


@REAL
def test_a_job_runs_inside_the_fence(world: World, jobs: JobManager) -> None:
    job = _start(jobs, world, f"echo x > {world.data}/prefs.json")
    assert job is not None and _until(lambda: job.finished)
    assert job.result is not None and job.result.fence_refused and (world.data / "prefs.json").read_text() == "{}"


@REAL
def test_a_foreground_job_moved_to_the_background_outlives_its_timeout(world: World, jobs: JobManager) -> None:
    job = _start(jobs, world, "sleep 30", background=False, timeout=2)
    assert job is not None and jobs.running("a") == []
    assert jobs.detach("a", job.id) and [j.id for j in jobs.running("a")] == [job.id]
    time.sleep(3.5)
    assert not job.finished, "the foreground time limit no longer applies once it is a background job"


@REAL
def test_the_buffer_is_bounded_and_reports_what_it_dropped(world: World, jobs: JobManager) -> None:
    tracemalloc.start()
    try:
        job = _start(jobs, world, "yes | head -c 30000000")
        assert job is not None and _until(lambda: job.finished, 60)
        peak = tracemalloc.get_traced_memory()[1]
    finally:
        tracemalloc.stop()
    text, nxt, skipped = job.read(0)
    assert len(text.encode()) <= RING_BYTES and skipped > 0 and nxt == 30_000_000
    assert peak < 40_000_000


@REAL
def test_a_read_never_cuts_a_character_in_two(world: World, jobs: JobManager) -> None:
    job = _start(jobs, world, r"printf 'a\xc3'; sleep 1; printf '\xa9b'")
    assert job is not None and _until(lambda: job.read(0)[0] == "a")
    text, nxt, _ = job.read(0)
    assert text == "a" and nxt == 1, "the half character waits for its other half"
    assert _until(lambda: job.finished) and job.read(nxt)[0] == "éb"
