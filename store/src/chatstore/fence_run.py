"""Run one shell command inside the fence (board C-166 S4, docs/plans/shell-fence.md). Never runs without the profile: if the fence cannot start, the result says so and nothing is run."""

from __future__ import annotations

import io
import os
import re
import shutil
import signal
import subprocess
import sys
import tempfile
import threading
import time
import uuid
from collections.abc import Callable, Mapping
from dataclasses import dataclass
from pathlib import Path
from typing import Protocol

from .fence_headless import (
    CLEAR_SECONDS,
    OK_NAME,
    PROBE_NAME,
    ULIMIT_LINE,
    HeadlessRefused,
    git_lifted_for,
    headless_env,
    is_poisoned,
    newest_pid_probe,
    poison,
    sweep,
    sweep_available,
    sweep_until_clear,
)
from .fence_liveness import Liveness
from .fence_nested import introduced, snapshot
from .fence_profile import ProfileError, profile_for
from .fence_scope import FenceScope
from .sandbox import MAX_OUTPUT_CHARS, cut_output
from .shell_limits import STANDARD

SANDBOX_EXEC = "/usr/bin/sandbox-exec"
BACKGROUND_SECONDS = STANDARD.background_seconds  # the longest a background command may run (the "run longer" switch raises it: shell_limits.py)
GRACE = 3  # seconds to wait for output after the kill
REFUSED = "operation not permitted"  # zsh prints it lower-case, other tools capitalised: compare folded


@dataclass(frozen=True)
class ShellResult:
    exit_code: int | None
    output: str  # cut with sandbox.cut_output
    timed_out: bool
    fence_refused: bool  # "Operation not permitted" (any case) seen in output under a non-zero exit
    seconds: float
    survivors: int | None = None  # headless only: processes still under this command's profile after the final sweep (0 when clean); None in the app's fence
    nested: bool | None = None  # headless only: the command introduced a nested git repository or a submodule link (fence_nested.py); None in the app's fence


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


LOCAL_TARGET = re.compile(r"localhost|127\.\d+\.\d+\.\d+|\b127\.\d\b|\[?::1\]?|0\.0\.0\.0|\.local\b", re.IGNORECASE)
CONNECT_FAILED = ("couldn't connect", "could not connect", "failed to connect", "connection refused", "operation not permitted", "network is unreachable", "no route to host", "unable to connect")


def refused_by_network_rules(command: str, output: str, code: int | None, scope: FenceScope) -> bool:
    """Did the fence's NETWORK rules (not a file rule) stop this command? A refused connect prints nothing of its own (`curl -w %{http_code}` says 000), so this is a heuristic and says so only
    when the command names a target the rules refuse (a local address while "Let the shell reach local ports" is off, or one of Margin's own ports) and the command failed to connect.
    Telling the model matters: it would otherwise retry, or conclude the server is down."""
    if code in (None, 0):
        return False
    text = output.lower()
    if not (any(word in text for word in CONNECT_FAILED) or text.strip().endswith("000")):
        return False
    if not scope.own_mac.shell_local and LOCAL_TARGET.search(command):
        return True
    return any(re.search(rf"[:\s/]{port}\b", command) for port in scope.margin_ports)


def _refusal(message: str, started: float) -> ShellResult:
    return ShellResult(None, f"The command was not run: {message}", False, True, time.monotonic() - started)


HEAD_BYTES = MAX_OUTPUT_CHARS * 2 // 5 * 4  # what cut_output keeps from the start (in characters), with room for 4-byte characters
TAIL_BYTES = MAX_OUTPUT_CHARS * 3 // 5 * 4


class _Keeper:
    """Reads a pipe in chunks and keeps only the start and the end of what came, so memory stays flat however much a command prints."""

    def __init__(self, on_chunk: Callable[[bytes], None] | None = None) -> None:
        self._on_chunk = on_chunk  # streaming: each piece is also handed on as it is read (nothing is kept for it here)
        self._lock = threading.Lock()
        self._head = bytearray()
        self._tail = bytearray()
        self._total = 0

    def read(self, pipe: io.RawIOBase) -> None:
        try:
            while chunk := pipe.read(65536):
                if self._on_chunk is not None:
                    self._on_chunk(chunk)
                with self._lock:
                    self._total += len(chunk)
                    room = HEAD_BYTES - len(self._head)
                    if room > 0:
                        self._head += chunk[:room]
                        chunk = chunk[room:]
                    self._tail += chunk
                    if len(self._tail) > 2 * TAIL_BYTES:
                        del self._tail[:-TAIL_BYTES]
        except (OSError, ValueError):
            pass
        finally:
            pipe.close()

    def text(self) -> str:
        """The output as `cut_output` would give it for the same text (the number left out is counted in bytes when the middle was dropped)."""
        with self._lock:
            head, tail, total = bytes(self._head), bytes(self._tail[-TAIL_BYTES:]), self._total
        if total <= len(head) + len(tail):
            return cut_output((head + tail).decode("utf-8", "replace"))
        first = head.decode("utf-8", "replace")[: MAX_OUTPUT_CHARS * 2 // 5]
        last = tail.decode("utf-8", "replace")[-(MAX_OUTPUT_CHARS * 3 // 5) :]
        return f"{first}\n[... {max(total - len(first.encode()) - len(last.encode()), 0)} characters left out ...]\n{last}"


def _descendants(root: int) -> list[int]:
    """Every process below `root` that is still linked to it by parent (a child that called setsid is still its parent's child). Best effort: empty if `ps` fails."""
    try:
        listing = subprocess.run(["/bin/ps", "-axo", "pid=,ppid="], capture_output=True, text=True, timeout=5, check=False).stdout
    except (OSError, subprocess.SubprocessError):
        return []
    children: dict[int, list[int]] = {}
    for line in listing.splitlines():
        parts = line.split()
        if len(parts) == 2 and parts[0].isdigit() and parts[1].isdigit():
            children.setdefault(int(parts[1]), []).append(int(parts[0]))
    found: list[int] = []
    queue = [root]
    while queue:
        for child in children.get(queue.pop(), []):
            if child not in found:
                found.append(child)
                queue.append(child)
    return found


def _kill_tree(proc: subprocess.Popen[bytes]) -> None:
    """End everything the command started: its descendants first (found while the leader is alive, so a child that left the group with setsid is found too), then the group.
    A daemon that double-forked and whose parent already exited cannot be found (its parent is launchd): that one survives."""
    for pid in _descendants(proc.pid):
        try:
            os.kill(pid, signal.SIGKILL)
        except OSError:
            pass
    _kill_group(proc)


def _kill_group(proc: subprocess.Popen[bytes]) -> None:
    try:
        os.killpg(proc.pid, signal.SIGKILL)
    except OSError:  # gone (ESRCH), or only an unreaped zombie leader is left (EPERM on macOS)
        pass


class Emptiable(Protocol):
    def empty(self, wait: float = 0.0) -> bool: ...


@dataclass
class Ended:
    """What the end-of-command procedure found: whether nothing is left for certain, and whether the original process group is known to be gone (its id may be reused then)."""

    cleared: bool = False
    group_gone: bool = False


def _end_everything(group: int, liveness: Emptiable, marker: str, probe: Path, killpg: Callable[[int, int], None] = os.killpg) -> Ended:
    """End what a headless command left behind and say whether it is certain that nothing is left: kill the whole original process group in a tight loop (a hopper that never left
    it is caught however fast it forks), sweep by sandbox profile, and wait for the liveness pipe to report that no descendant holds it. Gives up after CLEAR_SECONDS.
    The first "no such group" ends the group kills for good: the id could be handed to an unrelated process."""
    ended = Ended()
    end = time.monotonic() + CLEAR_SECONDS
    while time.monotonic() < end:
        for _ in range(0 if ended.group_gone else 200):  # each pass kills every member of the group at that instant; a new member starts in it only from a member
            try:
                killpg(group, signal.SIGKILL)
            except ProcessLookupError:
                ended.group_gone = True
                break
            except OSError:
                break
        sweep(marker, probe)
        if liveness.empty(0.02):
            ended.cleared = True
            return ended
    ended.cleared = liveness.empty()
    return ended


def run_fenced(command: str, scope: FenceScope, *, timeout: int = 120, env: Mapping[str, str] | None = None, sandbox_exec: str | None = None,
               on_chunk: Callable[[bytes], None] | None = None, stop: threading.Event | None = None, longer: threading.Event | None = None, background_seconds: int = BACKGROUND_SECONDS) -> ShellResult:
    """Run `command` in zsh under sandbox-exec, starting in `scope.cwd`. `env` replaces the base environment (tests pass a fake home); by default the store's own.
    `on_chunk` sees each piece of output as it is read (S9, see fence_stream.py); `stop`, once set, kills the process group like a timeout does (but `timed_out` stays False).
    `longer`, once set (the command moved to the background), restarts the time limit as `background_seconds` from then."""
    started = time.monotonic()
    sandbox_exec = SANDBOX_EXEC if sandbox_exec is None else sandbox_exec  # looked up per call so tests can repoint the constant
    if not os.access(sandbox_exec, os.X_OK):
        return _refusal("the macOS sandbox (sandbox-exec) is not available.", started)
    if scope.headless is not None and is_poisoned(scope.cwd):
        return _refusal("a process from an earlier command is still running in this folder.", started)
    if scope.headless is not None and not sweep_available():  # fail closed: without the sweep a command could leave a process behind that nothing can find
        print("chatstore: headless shell refused: sandbox_check is not available, so a command's leftovers could not be ended", file=sys.stderr)
        return _refusal("the headless shell cannot end what a command leaves behind on this Mac (the sweep is unavailable), so it is off.", started)
    scratch = Path(tempfile.mkdtemp(prefix="margin-fence-")).resolve()
    liveness: Liveness | None = None
    marker = uuid.uuid4().hex if scope.headless is not None else ""  # headless: a fresh marker per command, so the sweep can only match what THIS command started
    try:
        try:
            profile = profile_for(scope, scratch)
        except (ProfileError, HeadlessRefused) as err:
            return _refusal(str(err), started)
        base = os.environ if env is None else env
        if marker:
            (scratch / "home").mkdir()  # HOME of a headless command: empty
            (scratch / PROBE_NAME).touch()  # what the sweep asks each process about (fence_headless.py)
            (scratch / OK_NAME).touch()
        liveness = Liveness() if marker else None
        folders = [w for w in scope.writable if w.is_dir() and not (scope.headless is not None and git_lifted_for(scope.headless, w))] if marker else []  # the `git` grant: no nested-repository detection in the working folder
        before = [snapshot(w) for w in folders]
        argv = [sandbox_exec, "-p", profile, "/bin/zsh", "-c", (ULIMIT_LINE if marker else "") + command]
        try:
            proc = subprocess.Popen(
                argv,
                cwd=scope.cwd,
                env=fence_env(scratch, headless_env(scratch, base, marker) if marker else base),
                stdin=subprocess.DEVNULL,
                stdout=subprocess.PIPE,
                stderr=subprocess.STDOUT,
                bufsize=0,
                start_new_session=True,
                pass_fds=liveness.pass_fds if liveness is not None else (),
            )
            if liveness is not None:
                liveness.started()
        except OSError as err:
            if liveness is not None:
                liveness.close()
            return _refusal(f"the sandbox would not start ({err.strerror or err}).", started)
        if proc.stdout is None:
            _kill_group(proc)
            return _refusal("the sandbox gave no output pipe.", started)
        keeper = _Keeper(on_chunk)
        reader = threading.Thread(target=keeper.read, args=(proc.stdout,), daemon=True)
        reader.start()
        deadline = time.monotonic() + timeout
        extended = False
        swept = False
        ended = Ended()
        abandoned = False  # the end-of-command procedure could not clear the command: stop waiting for its output pipe
        while reader.is_alive() and time.monotonic() < deadline and not (stop and stop.is_set()):
            reader.join(0.1)
            if liveness is not None and not swept and proc.poll() is not None:  # the command is over: whatever still holds its output pipe is a leftover, and nothing may outlive the command
                swept = True
                ended = _end_everything(proc.pid, liveness, marker, scratch / PROBE_NAME)
                if not ended.cleared:
                    abandoned = True
                    break
            if longer is not None and longer.is_set() and not extended:
                extended, deadline = True, time.monotonic() + background_seconds
        stopped = bool(stop and stop.is_set()) and reader.is_alive()
        timed_out = reader.is_alive() and not stopped and not abandoned
        if timed_out or stopped or abandoned:
            if not abandoned:
                _kill_tree(proc)
            if liveness is not None and not swept:
                swept = True
                ended = _end_everything(proc.pid, liveness, marker, scratch / PROBE_NAME)
            reader.join(GRACE)  # a setsid'd descendant may still hold the pipe: take what was read and stop waiting (the daemon thread ends when it lets go)
        try:
            proc.wait(timeout=GRACE)
        except subprocess.TimeoutExpired:
            _kill_tree(proc)
        if not ended.group_gone:
            _kill_group(proc)  # a command that backgrounded work and exited leaves a group behind (not once the group is known gone: its id may be reused)
        code = None if timed_out or stopped else proc.returncode
        if liveness is not None and not swept:
            ended = _end_everything(proc.pid, liveness, marker, scratch / PROBE_NAME)
        survivors = sweep_until_clear(marker, scratch / PROBE_NAME) if marker else None
        if survivors is not None and liveness is not None and not (ended.cleared and liveness.empty()):  # something of the command still holds its pipe: it cannot be vouched for
            survivors = max(survivors, 1)
        if survivors == 0 and newest_pid_probe(scratch / PROBE_NAME):  # a process being born right now that no list could name
            survivors = 1
        nested = any(introduced(old, snapshot(w)) for old, w in zip(before, folders, strict=True)) if marker else None
        if survivors or nested:
            poison(scope.cwd)
        out = keeper.text()
        refused = (code is not None and code != 0 and REFUSED in out.lower()) or refused_by_network_rules(command, out, code, scope)
        return ShellResult(code, out, timed_out, refused, time.monotonic() - started, survivors, nested)
    finally:
        if liveness is not None:
            liveness.close()
        if marker:
            sweep(marker, scratch / PROBE_NAME)
        shutil.rmtree(scratch, ignore_errors=True)
