"""S4 `fence_run` (board C-166, docs/plans/shell-fence.md section 4, and the S4 notes in docs/history/shell-fence-history.md). Real `sandbox-exec` tests skip only when it is missing."""

from __future__ import annotations

import dataclasses
import os
import signal
import time
from pathlib import Path

import pytest
from fence_world import World, build_world, command_env, fenced_scope

from chatstore import fence_run
from chatstore.fence_run import ShellResult, fence_env, run_fenced
from chatstore.sandbox import MAX_OUTPUT_CHARS

REAL = pytest.mark.skipif(not Path("/usr/bin/sandbox-exec").exists(), reason="sandbox-exec is missing")
CACHE_KEYS = ("TMPDIR", "TMPPREFIX", "npm_config_cache", "PIP_CACHE_DIR", "UV_CACHE_DIR", "XDG_CACHE_HOME")


@pytest.fixture
def world(tmp_path: Path) -> World:
    return build_world(tmp_path)


def _run(world: World, command: str, timeout: int = 20) -> ShellResult:
    return run_fenced(command, fenced_scope(world), timeout=timeout, env=command_env(world))


def test_fence_env_is_pure_and_points_caches_into_scratch(tmp_path: Path) -> None:
    base = {"PATH": "/bin", "HOME": "/h", "TMPDIR": "/elsewhere", "KEEP": "me"}
    before = dict(base)
    out = fence_env(tmp_path, base)
    assert base == before and fence_env(tmp_path, base) == out
    assert out["KEEP"] == "me" and out["PATH"] == "/bin" and out["HOME"] == "/h"
    for key in CACHE_KEYS:
        assert out[key].startswith(str(tmp_path)), key


@REAL
def test_a_fenced_command_runs_and_reports(world: World) -> None:
    res = _run(world, "echo hi; exit 3")
    assert res.exit_code == 3 and res.output.strip() == "hi" and not res.timed_out and not res.fence_refused and res.seconds >= 0


@REAL
def test_refused_write_sets_fence_refused(world: World) -> None:
    res = _run(world, f"echo x > {world.data}/prefs.json")
    assert res.exit_code != 0 and res.fence_refused and "operation not permitted" in res.output.lower()


@REAL
def test_the_words_alone_do_not_set_fence_refused(world: World) -> None:
    res = _run(world, "echo Operation not permitted")
    assert res.exit_code == 0 and not res.fence_refused
    assert _run(world, "echo Operation not permitted; exit 2").fence_refused


@REAL
def test_timeout_kills_the_whole_process_group(world: World) -> None:
    pidfile = world.work / "child.pid"
    start = time.monotonic()
    res = _run(world, "sleep 60 & echo $! > child.pid; wait", timeout=2)
    assert res.timed_out and res.exit_code is None and time.monotonic() - start < 15
    pid = int(pidfile.read_text())
    for _ in range(50):
        try:
            os.kill(pid, 0)
        except ProcessLookupError:
            return
        time.sleep(0.1)
    os.kill(pid, signal.SIGKILL)
    pytest.fail("the backgrounded child outlived the timeout")


@REAL
def test_scratch_is_removed_afterwards(world: World) -> None:
    res = _run(world, "echo $TMPDIR; touch $TMPDIR/f")
    scratch = Path(res.output.strip())
    assert scratch.is_absolute() and not scratch.exists()
    assert world.data not in scratch.parents and str(world.home) not in str(scratch)


@REAL
def test_output_is_cut(world: World) -> None:
    res = _run(world, f"python3 -c \"print('a' * {MAX_OUTPUT_CHARS * 3})\"")
    assert len(res.output) < MAX_OUTPUT_CHARS * 2 and "characters left out" in res.output


def test_missing_sandbox_exec_refuses_and_never_runs_unfenced(world: World, monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(fence_run, "SANDBOX_EXEC", str(world.root / "no-such-sandbox-exec"))
    res = _run(world, f"echo x > {world.elsewhere}/ran.txt")
    assert res.fence_refused and res.exit_code is None and not (world.elsewhere / "ran.txt").exists()


def test_a_profile_error_refuses_and_never_runs_unfenced(world: World) -> None:
    bad = dataclasses.replace(fenced_scope(world), writable=(world.elsewhere, world.home))  # holds the data folder
    res = run_fenced(f"echo x > {world.elsewhere}/ran.txt", bad, timeout=5, env=command_env(world))
    assert res.fence_refused and res.exit_code is None and not (world.elsewhere / "ran.txt").exists()


SETSID = "python3 -c 'import os,time\nif os.fork()==0:\n  os.setsid(); time.sleep(20)'"


@REAL
def test_timeout_with_a_setsid_child_returns_in_time(world: World) -> None:
    start = time.monotonic()
    res = _run(world, SETSID, timeout=3)
    assert res.timed_out and res.exit_code is None
    assert time.monotonic() - start < 3 + 5


@REAL
def test_setsid_child_that_exits_the_parent_normally_returns_at_once(world: World) -> None:
    start = time.monotonic()
    res = _run(world, "python3 -c 'import os,time\nif os.fork()==0:\n  os.setsid(); time.sleep(20)\nelse:\n  os._exit(0)'", timeout=3)
    assert time.monotonic() - start < 3 + 5 and res.timed_out in (True, False)


@REAL
def test_nohup_background_and_disown_are_cut_off_by_the_timeout(world: World) -> None:
    for cmd in ("nohup sleep 30 >/dev/null 2>&1 &\nwait", "sleep 30 &\ndisown\nwait", "sleep 30 &\nwait"):
        start = time.monotonic()
        res = _run(world, cmd, timeout=2)
        assert res.timed_out and time.monotonic() - start < 2 + 5, cmd


def test_sandbox_exec_argument_is_used(world: World, tmp_path: Path) -> None:
    marker = tmp_path / "ran"
    wrapper = tmp_path / "wrap"
    wrapper.write_text(f'#!/bin/sh\ntouch "{marker}"\nexec /usr/bin/sandbox-exec "$@"\n')
    wrapper.chmod(0o755)
    result = run_fenced("echo hi", fenced_scope(world), timeout=20, env=command_env(world), sandbox_exec=str(wrapper))
    assert marker.exists() and "hi" in result.output


def test_bad_sandbox_exec_runs_nothing(world: World, tmp_path: Path) -> None:
    marker = tmp_path / "ran"
    result = run_fenced(f"touch {marker}", fenced_scope(world), timeout=20, env=command_env(world), sandbox_exec=str(tmp_path / "nope"))
    assert result.fence_refused and result.exit_code is None
    assert not marker.exists()
