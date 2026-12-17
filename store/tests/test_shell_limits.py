"""C-422 Slice 1 (D9): the limits table, and that the routes, the runner and the job manager read the table of the scope's own switch."""

from __future__ import annotations

import threading
from pathlib import Path

import pytest
from fence_world import build_world, fenced_scope

from chatstore import fence_jobs, shell_routes
from chatstore.fence_jobs import Job, JobManager
from chatstore.fence_run import ShellResult
from chatstore.fence_scope import FenceScope
from chatstore.local_access import OwnMac
from chatstore.shell_limits import LONG, STANDARD, limits_for


def test_the_standard_table_is_what_the_shell_always_had() -> None:
    assert (STANDARD.default_timeout, STANDARD.max_timeout, STANDARD.background_seconds) == (120, 600, 4 * 3600)
    assert (STANDARD.max_running, STANDARD.per_conversation) == (8, 4)
    assert (STANDARD.ring_bytes, STANDARD.keep_finished, STANDARD.max_finished, STANDARD.max_finished_bytes) == (1_000_000, 600, 40, 16_000_000)
    assert (shell_routes.DEFAULT_TIMEOUT, shell_routes.MAX_TIMEOUT) == (120, 600)
    assert (fence_jobs.RING_BYTES, fence_jobs.MAX_RUNNING, fence_jobs.PER_CONVERSATION) == (1_000_000, 8, 4)


def test_the_long_table_is_the_one_in_the_plan_and_every_cap_is_finite() -> None:
    assert (LONG.default_timeout, LONG.max_timeout, LONG.background_seconds) == (600, 3600, 24 * 3600)
    assert (LONG.max_running, LONG.per_conversation) == (16, 8)
    assert (LONG.ring_bytes, LONG.keep_finished, LONG.max_finished, LONG.max_finished_bytes) == (4_000_000, 3600, 80, 64_000_000)
    for name in LONG.__dataclass_fields__:
        assert 0 < getattr(LONG, name) < 10**9, name
        assert getattr(LONG, name) >= getattr(STANDARD, name), name
    assert limits_for(True) is LONG and limits_for(False) is STANDARD


def test_the_command_length_limit_is_not_a_switch() -> None:
    assert shell_routes.MAX_COMMAND == 20_000


def _manager(monkeypatch: pytest.MonkeyPatch, started: list[dict[str, object]]) -> tuple[JobManager, threading.Event]:
    """A job manager whose commands never start a process: a fake runner records its arguments, waits, then fails (the manager turns that into a result)."""
    release = threading.Event()

    def fake_run(command: str, scope: FenceScope, **kw: object) -> ShellResult:
        started.append(kw)
        release.wait(5)
        raise RuntimeError("stop")

    monkeypatch.setattr(fence_jobs, "run_fenced", fake_run)
    return JobManager(), release


def test_the_caps_come_from_the_scope(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    world = build_world(tmp_path)
    started: list[dict[str, object]] = []
    manager, release = _manager(monkeypatch, started)
    try:
        standard = fenced_scope(world)
        jobs = [manager.start("c", "x", standard, timeout=1, background=True) for _ in range(5)]
        assert [j is not None for j in jobs] == [True, True, True, True, False]  # 4 per conversation
        longer = fenced_scope(world, own_mac=OwnMac(shell_long_runs=True))
        more = [manager.start("c", "x", longer, timeout=1, background=True) for _ in range(5)]
        assert [j is not None for j in more] == [True, True, True, True, False]  # 8 per conversation now: 4 were running, 4 more fit
        assert all(j is not None and j._ring_bytes == LONG.ring_bytes for j in more[:4])
        back = manager.start("c", "x", standard, timeout=1, background=True)
        assert back is None  # the standard caps apply again: 8 are running, over 4
        assert {kw["background_seconds"] for kw in started} == {STANDARD.background_seconds, LONG.background_seconds}
    finally:
        release.set()
        manager.stop_all()


def test_a_job_keeps_the_ring_and_retention_of_its_own_table() -> None:
    job = Job(1, "c", "x", "/", True, limits=LONG)
    job.feed(b"a" * (STANDARD.ring_bytes + 10))
    assert job.size == STANDARD.ring_bytes + 10  # the long table keeps more than the standard 1 MB
    short = Job(2, "c", "x", "/", True)
    short.feed(b"a" * (STANDARD.ring_bytes + 10))
    assert short.size == STANDARD.ring_bytes
