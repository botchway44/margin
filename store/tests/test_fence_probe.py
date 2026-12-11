"""fence_available: the canary that proves the fence works on this Mac (board C-166 S5, docs/plans/shell-fence.md)."""

from __future__ import annotations

import os
import subprocess

import pytest

from chatstore import fence_probe
from chatstore.fence_run import SANDBOX_EXEC, ShellResult, run_fenced
from chatstore.fence_scope import FenceScope

needs_fence = pytest.mark.skipif(not os.access(SANDBOX_EXEC, os.X_OK), reason="no sandbox-exec on this machine")


@pytest.fixture(autouse=True)
def fresh_cache() -> None:
    fence_probe.reset_cache()


@needs_fence
def test_true_with_the_real_fence() -> None:
    assert fence_probe.fence_available() is True


def test_false_when_sandbox_exec_path_is_wrong() -> None:
    assert fence_probe.fence_available("/nonexistent/sandbox-exec") is False


def test_false_when_the_fence_does_not_refuse(monkeypatch: pytest.MonkeyPatch) -> None:
    def allow_all(command: str, scope: object, **kw: object) -> ShellResult:
        subprocess.run(["/bin/sh", "-c", command], check=False)  # an unfenced run: both writes really happen
        return ShellResult(0, "", False, False, 0.0)

    monkeypatch.setattr(fence_probe, "run_fenced", allow_all)
    assert fence_probe.fence_available() is False


def test_false_when_run_fenced_raises(monkeypatch: pytest.MonkeyPatch) -> None:
    def boom(command: str, scope: object, **kw: object) -> ShellResult:
        raise RuntimeError("boom")

    monkeypatch.setattr(fence_probe, "run_fenced", boom)
    assert fence_probe.fence_available() is False


@needs_fence
def test_cached_until_reset(monkeypatch: pytest.MonkeyPatch) -> None:
    calls: list[str] = []

    def counting(command: str, scope: FenceScope, **kw: object) -> ShellResult:
        calls.append(command)
        return run_fenced(command, scope, timeout=20)

    monkeypatch.setattr(fence_probe, "run_fenced", counting)
    assert fence_probe.fence_available() is True
    n = len(calls)
    assert n > 0
    assert fence_probe.fence_available() is True
    assert len(calls) == n
    fence_probe.reset_cache()
    assert fence_probe.fence_available() is True
    assert len(calls) == 2 * n
