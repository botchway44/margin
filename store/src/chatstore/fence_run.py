"""Run one shell command inside the fence (board C-166 S4, docs/plans/shell-fence.md). Never runs without the profile: if the fence cannot start, the result says so and nothing is run."""

from __future__ import annotations

import os
import shutil
import signal
import subprocess
import tempfile
import time
from collections.abc import Mapping
from dataclasses import dataclass
from pathlib import Path

from .fence_profile import ProfileError, profile_for
from .fence_scope import FenceScope
from .sandbox import cut_output

SANDBOX_EXEC = "/usr/bin/sandbox-exec"
GRACE = 3  # seconds to wait for output after the kill
REFUSED = "operation not permitted"  # zsh prints it lower-case, other tools capitalised: compare folded


@dataclass(frozen=True)
class ShellResult:
    exit_code: int | None
    output: str  # cut with sandbox.cut_output
    timed_out: bool
    fence_refused: bool  # "Operation not permitted" (any case) seen in output under a non-zero exit
    seconds: float


def fence_env(scratch: Path, base: Mapping[str, str]) -> dict[str, str]:
    """`base` with every temp and cache folder pointed into `scratch` (the only writable place besides the chat's folders). Pure; drops nothing else."""
    env = dict(base)
    env["TMPDIR"] = str(scratch)
    env["TMPPREFIX"] = str(scratch / "zsh")
    env["npm_config_cache"] = str(scratch / "npm")
    env["PIP_CACHE_DIR"] = str(scratch / "pip")
    env["UV_CACHE_DIR"] = str(scratch / "uv")
    env["XDG_CACHE_HOME"] = str(scratch / "xdg")
    return env


def _refusal(message: str, started: float) -> ShellResult:
    return ShellResult(None, f"The command was not run: {message}", False, True, time.monotonic() - started)


def _text(data: str | bytes | None) -> str:
    """`TimeoutExpired.output` is bytes even for a text-mode pipe."""
    return data.decode("utf-8", "replace") if isinstance(data, bytes) else data or ""


def _kill_group(proc: subprocess.Popen[str]) -> None:
    try:
        os.killpg(proc.pid, signal.SIGKILL)
    except OSError:  # gone (ESRCH), or only an unreaped zombie leader is left (EPERM on macOS)
        pass


def run_fenced(command: str, scope: FenceScope, *, timeout: int = 120, env: Mapping[str, str] | None = None, sandbox_exec: str | None = None) -> ShellResult:
    """Run `command` in zsh under sandbox-exec, starting in `scope.cwd`. `env` replaces the base environment (tests pass a fake home); by default the store's own."""
    started = time.monotonic()
    sandbox_exec = SANDBOX_EXEC if sandbox_exec is None else sandbox_exec  # looked up per call so tests can repoint the constant
    if not os.access(sandbox_exec, os.X_OK):
        return _refusal("the macOS sandbox (sandbox-exec) is not available.", started)
    scratch = Path(tempfile.mkdtemp(prefix="margin-fence-")).resolve()
    try:
        try:
            profile = profile_for(scope, scratch)
        except ProfileError as err:
            return _refusal(str(err), started)
        argv = [sandbox_exec, "-p", profile, "/bin/zsh", "-c", command]
        try:
            proc = subprocess.Popen(
                argv,
                cwd=scope.cwd,
                env=fence_env(scratch, os.environ if env is None else env),
                stdin=subprocess.DEVNULL,
                stdout=subprocess.PIPE,
                stderr=subprocess.STDOUT,
                text=True,
                errors="replace",
                start_new_session=True,
            )
        except OSError as err:
            return _refusal(f"the sandbox would not start ({err.strerror or err}).", started)
        timed_out = False
        try:
            out, _ = proc.communicate(timeout=timeout)
        except subprocess.TimeoutExpired as late:
            timed_out = True
            _kill_group(proc)
            out = _text(late.output)
            try:
                out, _ = proc.communicate(timeout=GRACE)
            except subprocess.TimeoutExpired as stuck:  # a setsid'd descendant still holds the pipe: take what was read and stop waiting
                out = _text(stuck.output) or out
                for pipe in (proc.stdout, proc.stdin):
                    if pipe is not None:
                        pipe.close()
                try:
                    proc.wait(timeout=GRACE)
                except subprocess.TimeoutExpired:
                    pass
        _kill_group(proc)  # a command that backgrounded work and exited leaves a group behind
        code = None if timed_out else proc.returncode
        refused = code is not None and code != 0 and REFUSED in out.lower()
        return ShellResult(code, cut_output(out or ""), timed_out, refused, time.monotonic() - started)
    finally:
        shutil.rmtree(scratch, ignore_errors=True)
