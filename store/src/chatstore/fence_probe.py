"""Is the shell fence usable on this Mac? (board C-166 S5, docs/plans/shell-fence.md). A canary: a write into an allowed folder must work and a write into a refused one must fail, by the fence's doing. Any doubt answers False; never raises."""

from __future__ import annotations

import os
import shutil
import tempfile
from dataclasses import replace
from pathlib import Path

from .fence_headless import headless_for
from .fence_run import SANDBOX_EXEC, run_fenced
from .fence_scope import FenceScope

_CANARY_TIMEOUT = 20
_cache: dict[str, bool] = {}


def reset_cache() -> None:
    """Forget the answer (tests)."""
    _cache.clear()


def _canary(sandbox_exec: str) -> bool:
    root = Path(tempfile.mkdtemp(prefix="margin-canary-")).resolve()
    try:
        allowed, refused, data = root / "allowed", root / "refused", root / "data"
        for folder in (allowed, refused, data):
            folder.mkdir()
        scope = FenceScope(cwd=allowed, writable=(allowed,), readable_private=(), data_names=(data,), deny_write_extra=())
        env = {"PATH": "/usr/bin:/bin", "HOME": str(root)}
        good = run_fenced(f"echo ok > {allowed}/f", scope, timeout=_CANARY_TIMEOUT, env=env, sandbox_exec=sandbox_exec)
        bad = run_fenced(f"echo no > {refused}/f", scope, timeout=_CANARY_TIMEOUT, env=env, sandbox_exec=sandbox_exec)
        wrote = (allowed / "f").is_file() and good.exit_code == 0 and not good.timed_out and not good.fence_refused
        blocked = not (refused / "f").exists() and bad.exit_code not in (0, None) and not bad.timed_out and bad.fence_refused
        return wrote and blocked
    finally:
        shutil.rmtree(root, ignore_errors=True)


def fence_available(sandbox_exec: str = SANDBOX_EXEC) -> bool:
    """True only when the fence ran both canary writes as expected. Cached per `sandbox_exec` for the life of the process."""
    if sandbox_exec in _cache:
        return _cache[sandbox_exec]
    try:
        answer = os.access(sandbox_exec, os.X_OK) and _canary(sandbox_exec)
    except Exception:
        answer = False
    _cache[sandbox_exec] = answer
    return answer


def _headless_canary(sandbox_exec: str) -> bool:
    """One trivial command under the HEADLESS profile (its extra rules can fail to compile or to start a shell on a macOS the app's canary passes on), and a refused write."""
    root = Path(tempfile.mkdtemp(prefix="margin-canary-")).resolve()
    try:
        allowed, refused, data = root / "allowed", root / "refused", root / "data"
        for folder in (allowed, refused, data):
            folder.mkdir()
        base = FenceScope(cwd=allowed, writable=(allowed,), readable_private=(), data_names=(data,), deny_write_extra=())
        scope = replace(base, headless=headless_for(base, os.environ.get("PATH", "")))
        env = {"PATH": os.environ.get("PATH", "/usr/bin:/bin")}
        good = run_fenced("echo ok", scope, timeout=_CANARY_TIMEOUT, env=env, sandbox_exec=sandbox_exec)
        bad = run_fenced(f"echo no > {refused}/f", scope, timeout=_CANARY_TIMEOUT, env=env, sandbox_exec=sandbox_exec)
        return good.exit_code == 0 and good.output.strip() == "ok" and not (refused / "f").exists() and bad.exit_code not in (0, None)
    finally:
        shutil.rmtree(root, ignore_errors=True)


def headless_available(sandbox_exec: str = SANDBOX_EXEC) -> bool:
    """True only when a trivial command ran under the headless profile. Cached like `fence_available`; any doubt answers False."""
    key = f"headless:{sandbox_exec}"
    if key not in _cache:
        try:
            _cache[key] = os.access(sandbox_exec, os.X_OK) and _headless_canary(sandbox_exec)
        except (OSError, ValueError):
            _cache[key] = False
    return _cache[key]
