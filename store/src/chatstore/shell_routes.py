"""POST /api/shell/run: run one shell command inside the fence (board C-166 S6, docs/plans/shell-fence.md).

server.py checks the page token and the body size, then calls `handle`. Here: the conversation must be one the store knows, the scope is made by the
store from that conversation (never from the page), the page may add only `once` folders and each must be one the guard just asked about for this exact
command, and nothing runs unless the fence passed its canary (`fence_available`). There is no fallback to an unfenced run. The log keeps the program's name only.
"""

from __future__ import annotations

import json
import os
import time
from collections.abc import Callable
from dataclasses import dataclass, replace
from pathlib import Path

from . import sourcelog
from .chatdirs import SAFE_ID, ChatDirs
from .fence_grants import NO_GRANTS, Grants
from .fence_headless import EXTRA_HOME_VAR, headless_for, is_poisoned
from .fence_jobs import JOBS, Job
from .fence_probe import fence_available, headless_available
from .fence_profile import ProfileError
from .fence_run import ShellResult, run_fenced
from .fence_scope import FenceScope, fence_scope
from .fence_stream import Chunk, Gap, Moved, follow
from .folderguard import GuardRoots, check
from .guardscope import allowed_private, attached_always
from .local_access import OFF, OwnMac
from .shell_limits import STANDARD

MAX_COMMAND = 20_000  # characters
DEFAULT_TIMEOUT = STANDARD.default_timeout  # the standard limits: with "Let commands run longer" on, the scope's own table applies (shell_limits.py)
MAX_TIMEOUT = STANDARD.max_timeout  # seconds
MAX_ONCE = 20
SEND_TIMEOUT = 30.0  # seconds one write of the stream may block: a page that stops reading must not hold a request thread (and its command) for ever
EARLIER = "a process from an earlier command is still running"
UNAVAILABLE = "The shell fence is not available on this Mac, so the shell is off. Restart Margin to retry."
Answer = tuple[int, dict[str, object]]


def _no(status: int, message: str) -> Answer:
    return status, {"error": message}


def once_paths(raw: object) -> list[Path] | None:
    """The `once` list of the body as paths, or None when it is not a short list of absolute paths."""
    if raw is None:
        return []
    if not isinstance(raw, list) or len(raw) > MAX_ONCE:
        return None
    if not all(isinstance(item, str) and item.startswith("/") and "\x00" not in item for item in raw):
        return None
    return [Path(str(item)) for item in raw]


def handle(body: dict[str, object], *, conv: str, dirs: ChatDirs, data_dir: Path, home: Path, opened: Path | None,
           own_mac: OwnMac = OFF, margin_ports: tuple[int, ...] = (), headless: bool = False, grants: Grants = NO_GRANTS) -> Answer:
    """Read `once` out of the body, then `shell_run`. `own_mac` and `margin_ports` come from the store (local_access.py), never from the page; the default is every switch off."""
    once = once_paths(body.get("once"))
    if once is None:
        return _no(400, "once is a short list of full folder paths.")
    return shell_run(body, conv=conv, dirs=dirs, data_dir=data_dir, home=home, opened=opened, once=once, own_mac=own_mac, margin_ports=margin_ports, headless=headless, grants=grants)


def handle_stream(body: dict[str, object], *, conv: str, dirs: ChatDirs, data_dir: Path, home: Path, opened: Path | None,
                  own_mac: OwnMac = OFF, margin_ports: tuple[int, ...] = (), headless: bool = False, grants: Grants = NO_GRANTS) -> Answer | Prepared:
    """The checks of `handle`, but a command that passes is returned for `stream_run` instead of being run."""
    once = once_paths(body.get("once"))
    if once is None:
        return _no(400, "once is a short list of full folder paths.")
    return prepare(body, conv=conv, dirs=dirs, data_dir=data_dir, home=home, opened=opened, once=once, own_mac=own_mac, margin_ports=margin_ports, headless=headless, grants=grants)


def _asked(command: str, folder: Path, *, conv: str, dirs: ChatDirs, data_dir: Path, home: Path, always: list[Path]) -> dict[str, object]:
    roots = GuardRoots(data_dir=data_dir, allowed_private=allowed_private(dirs, conv, data_dir), inside=always, legacy=dirs.legacy_roots())
    return check("exec_shell_command", {"command": command}, folder=folder, home=home, roots=roots, granted=[])


@dataclass(frozen=True)
class Prepared:
    """A command that passed every check: what to run, where, for how long."""

    command: str
    scope: FenceScope
    timeout: int


def prepare(body: dict[str, object], *, conv: str, dirs: ChatDirs, data_dir: Path, home: Path, opened: Path | None, once: list[Path],
            own_mac: OwnMac = OFF, margin_ports: tuple[int, ...] = (), headless: bool = False, grants: Grants = NO_GRANTS) -> Answer | Prepared:
    """All the checks of a run, in order, ending with the scope. An `Answer` is a refusal: nothing was run or made.
    `headless` (the store was started with --headless-shell): the "own Mac" switches are ignored (all off, so the standard limits) and the scope gets the strict headless fence."""
    own_mac = OFF if headless else own_mac
    approved = headless and body.get("approved") is True  # a person said yes to this command (margin-cli only, or approve-all mode); ignored when the store is not headless
    limits = own_mac.limits()
    command, timeout = body.get("command"), body.get("timeout", limits.default_timeout)
    if not isinstance(command, str) or not command.strip() or "\x00" in command:
        return _no(400, "Send the command to run as text.")
    if len(command) > MAX_COMMAND:
        return _no(400, f"That command is too long (the limit is {MAX_COMMAND} characters).")
    if isinstance(timeout, bool) or not isinstance(timeout, int) or timeout < 1:
        return _no(400, "The time limit must be a whole number of seconds, 1 or more.")
    timeout = min(timeout, limits.max_timeout)
    if not SAFE_ID.fullmatch(conv):
        return _no(400, "Send the conversation id (x-conversation-id).")
    if not fence_available():  # before anything else is looked at or made: no fence, no shell
        return _no(503, UNAVAILABLE)
    chat = dirs.chat(conv)
    if not chat.is_dir():
        return _no(404, "That conversation is not known here.")
    always = attached_always(dirs, conv, data_dir, home)
    verdict = _asked(command, opened or dirs.work(conv), conv=conv, dirs=dirs, data_dir=data_dir, home=home, always=always)
    if verdict["verdict"] == "blocked" and not approved:
        return _no(403, "That command reaches Margin's private data, so it was not run.")
    asked = verdict.get("paths")
    folders = {os.path.realpath(item["dir"]) for item in asked if isinstance(item, dict) and isinstance(item.get("dir"), str)} if isinstance(asked, list) else set()
    if any(os.path.realpath(folder) not in folders for folder in once):
        return _no(403, "That folder was not asked about for this command, so it was not allowed.")
    try:
        scope = fence_scope(data_dir=data_dir, home=home, chat_dir=chat, opened=opened, always=always, once=once,
                            readable_private=allowed_private(dirs, conv, data_dir), code_dirs=[Path(__file__).resolve().parent],
                            own_mac=own_mac, margin_ports=margin_ports)
    except (ProfileError, ValueError) as error:
        return _no(400, f"The command was not run: {error}")
    scope.cwd.mkdir(parents=True, exist_ok=True)  # a new chat's work/ is made on the first command
    if headless and is_poisoned(scope.cwd):
        return _no(409, EARLIER)
    if headless:
        scope = replace(scope, headless=headless_for(scope, os.environ.get("PATH", ""), extra_home=os.environ.get(EXTRA_HOME_VAR), grants=replace(grants, approved=approved)))
    return Prepared(command, scope, timeout)


def mode(headless: bool, grants: Grants = NO_GRANTS) -> Answer:
    """GET /api/shell/mode: is the fence usable on this Mac, and was this store started with --headless-shell? (margin-cli asks before it offers a shell)"""
    return 200, {"available": fence_available() and (headless_available() if headless else True), "headless": headless, "grants": grants.names(), "survivorReport": headless}


def answer_of(result: ShellResult, command: str) -> dict[str, object]:
    """The JSON of a finished command (also the last line of a stream); the log keeps the program's name only."""
    sourcelog.write("sandbox", "shell.run", program=sourcelog.program_of(command), exit=result.exit_code if result.exit_code is not None else "none",
                    timed_out=result.timed_out, refused=result.fence_refused, seconds=round(result.seconds, 2), chars=len(result.output))
    answer: dict[str, object] = {"exit_code": result.exit_code, "output": result.output, "timed_out": result.timed_out, "fence_refused": result.fence_refused, "seconds": round(result.seconds, 2)}
    if result.survivors is not None:  # headless only: the app's reply stays byte-identical
        answer["survivors"] = result.survivors
    if result.nested is not None:  # headless only: a nested git repository or submodule link was introduced (fence_nested.py): the folder is refused from now on
        answer["nested"] = result.nested
    return answer


def shell_run(body: dict[str, object], *, conv: str, dirs: ChatDirs, data_dir: Path, home: Path, opened: Path | None, once: list[Path],
              own_mac: OwnMac = OFF, margin_ports: tuple[int, ...] = (), headless: bool = False, grants: Grants = NO_GRANTS) -> Answer:
    ready = prepare(body, conv=conv, dirs=dirs, data_dir=data_dir, home=home, opened=opened, once=once, own_mac=own_mac, margin_ports=margin_ports, headless=headless, grants=grants)
    if not isinstance(ready, Prepared):
        return ready
    if body.get("background") is True:
        return start_background(ready, conv)
    result = run_fenced(ready.command, ready.scope, timeout=ready.timeout)
    return 200, answer_of(result, ready.command)


TOO_MANY = "Too many commands are running already. Stop one first."
FIRST_LOOK = 1.5  # seconds a background start waits to bring back the first output


def start_background(ready: Prepared, conv: str) -> Answer:
    """Start the command as a background job (always in the fence) and answer with its id and what it printed in the first moments."""
    job = JOBS.start(conv, ready.command, ready.scope, timeout=ready.scope.own_mac.limits().background_seconds, background=True)
    if job is None:
        return _no(429, TOO_MANY)
    end = time.monotonic() + FIRST_LOOK
    while not job.finished and time.monotonic() < end:
        job.wait(job.offset, 0.1)
    sourcelog.write("sandbox", "shell.background", program=sourcelog.program_of(ready.command), job=job.id)
    return 200, {"job": job.id, "background": True, "output": job.cut_output(), "exit_code": job.result.exit_code if job.result else None,
                 "running": not job.finished}


def begin_stream(ready: Prepared, conv: str) -> Answer | Job:
    """Start a prepared command as a foreground job (the page can still move it to the background), or say why not."""
    job = JOBS.start(conv, ready.command, ready.scope, timeout=ready.timeout, background=False)
    return job if job is not None else _no(429, TOO_MANY)


def stream_run(job: Job, write: Callable[[bytes], None], gone: Callable[[], bool] = lambda: False) -> None:
    """`write` one JSON line for the job (`{"job": id}`), one per piece of output as it comes (`{"text": ...}`; `{"gap": N}` where N bytes were dropped), then `{"done": ...}`. When `write` fails or `gone()` says so, the page
    has left (Stop, a reload): a foreground command's process group is killed. A command moved to the background ends the stream with `detached` and runs on."""
    events = follow(job, gone)
    try:
        write(json.dumps({"job": job.id}).encode() + b"\n")
        for event in events:
            if isinstance(event, Chunk):
                line: dict[str, object] = {"text": event.text}
            elif isinstance(event, Gap):
                line = {"gap": event.skipped}  # its own line: output only ever travels inside a "text" string, so it cannot make one
            elif isinstance(event, Moved):
                line = {"done": {"detached": True, "job": event.job, "output": event.output, "exit_code": None, "timed_out": False, "fence_refused": False,
                                 "seconds": round(time.time() - job.started_at, 2)}}
            else:
                line = {"done": answer_of(event, job.command)}
            write(json.dumps(line).encode() + b"\n")
    except OSError:
        pass
    finally:
        if not job.background and not job.finished:  # the page left (or the loop ended early): a command nobody is waiting for stops
            job.stopped = True
            job.stop_event.set()
        events.close()
