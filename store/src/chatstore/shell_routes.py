"""POST /api/shell/run: run one shell command inside the fence (board C-166 S6, docs/plans/shell-fence.md).

server.py checks the page token and the body size, then calls `handle`. Here: the conversation must be one the store knows, the scope is made by the
store from that conversation (never from the page), the page may add only `once` folders and each must be one the guard just asked about for this exact
command, and nothing runs unless the fence passed its canary (`fence_available`). There is no fallback to an unfenced run. The log keeps the program's name only.
"""

from __future__ import annotations

import json
import os
import threading
from collections.abc import Callable
from dataclasses import dataclass
from pathlib import Path

from . import sourcelog
from .chatdirs import SAFE_ID, ChatDirs
from .fence_probe import fence_available
from .fence_profile import ProfileError
from .fence_run import ShellResult, run_fenced
from .fence_stream import Chunk, stream_fenced
from .fence_scope import FenceScope, fence_scope
from .folderguard import GuardRoots, check
from .guardscope import allowed_private, attached_always

MAX_COMMAND = 20_000  # characters
DEFAULT_TIMEOUT = 120
MAX_TIMEOUT = 600  # seconds
MAX_ONCE = 20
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


def handle(body: dict[str, object], *, conv: str, dirs: ChatDirs, data_dir: Path, home: Path, opened: Path | None) -> Answer:
    """Read `once` out of the body, then `shell_run`."""
    once = once_paths(body.get("once"))
    if once is None:
        return _no(400, "once is a short list of full folder paths.")
    return shell_run(body, conv=conv, dirs=dirs, data_dir=data_dir, home=home, opened=opened, once=once)


def handle_stream(body: dict[str, object], *, conv: str, dirs: ChatDirs, data_dir: Path, home: Path, opened: Path | None) -> Answer | Prepared:
    """The checks of `handle`, but a command that passes is returned for `stream_run` instead of being run."""
    once = once_paths(body.get("once"))
    if once is None:
        return _no(400, "once is a short list of full folder paths.")
    return prepare(body, conv=conv, dirs=dirs, data_dir=data_dir, home=home, opened=opened, once=once)


def _asked(command: str, folder: Path, *, conv: str, dirs: ChatDirs, data_dir: Path, home: Path, always: list[Path]) -> dict[str, object]:
    roots = GuardRoots(data_dir=data_dir, allowed_private=allowed_private(dirs, conv, data_dir), inside=always, legacy=dirs.legacy_roots())
    return check("exec_shell_command", {"command": command}, folder=folder, home=home, roots=roots, granted=[])


@dataclass(frozen=True)
class Prepared:
    """A command that passed every check: what to run, where, for how long."""

    command: str
    scope: FenceScope
    timeout: int


def prepare(body: dict[str, object], *, conv: str, dirs: ChatDirs, data_dir: Path, home: Path, opened: Path | None, once: list[Path]) -> Answer | Prepared:
    """All the checks of a run, in order, ending with the scope. An `Answer` is a refusal: nothing was run or made."""
    command, timeout = body.get("command"), body.get("timeout", DEFAULT_TIMEOUT)
    if not isinstance(command, str) or not command.strip() or "\x00" in command:
        return _no(400, "Send the command to run as text.")
    if len(command) > MAX_COMMAND:
        return _no(400, f"That command is too long (the limit is {MAX_COMMAND} characters).")
    if isinstance(timeout, bool) or not isinstance(timeout, int) or timeout < 1:
        return _no(400, "The time limit must be a whole number of seconds, 1 or more.")
    timeout = min(timeout, MAX_TIMEOUT)
    if not SAFE_ID.fullmatch(conv):
        return _no(400, "Send the conversation id (x-conversation-id).")
    if not fence_available():  # before anything else is looked at or made: no fence, no shell
        return _no(503, UNAVAILABLE)
    chat = dirs.chat(conv)
    if not chat.is_dir():
        return _no(404, "That conversation is not known here.")
    always = attached_always(dirs, conv, data_dir, home)
    verdict = _asked(command, opened or dirs.work(conv), conv=conv, dirs=dirs, data_dir=data_dir, home=home, always=always)
    if verdict["verdict"] == "blocked":
        return _no(403, "That command reaches Margin's private data, so it was not run.")
    asked = verdict.get("paths")
    folders = {os.path.realpath(item["dir"]) for item in asked if isinstance(item, dict) and isinstance(item.get("dir"), str)} if isinstance(asked, list) else set()
    if any(os.path.realpath(folder) not in folders for folder in once):
        return _no(403, "That folder was not asked about for this command, so it was not allowed.")
    try:
        scope = fence_scope(data_dir=data_dir, home=home, chat_dir=chat, opened=opened, always=always, once=once,
                            readable_private=allowed_private(dirs, conv, data_dir), code_dirs=[Path(__file__).resolve().parent])
    except (ProfileError, ValueError) as error:
        return _no(400, f"The command was not run: {error}")
    scope.cwd.mkdir(parents=True, exist_ok=True)  # a new chat's work/ is made on the first command
    return Prepared(command, scope, timeout)


def answer_of(result: ShellResult, command: str) -> dict[str, object]:
    """The JSON of a finished command (also the last line of a stream); the log keeps the program's name only."""
    sourcelog.write("sandbox", "shell.run", program=sourcelog.program_of(command), exit=result.exit_code if result.exit_code is not None else "none",
                    timed_out=result.timed_out, refused=result.fence_refused, seconds=round(result.seconds, 2), chars=len(result.output))
    return {"exit_code": result.exit_code, "output": result.output, "timed_out": result.timed_out, "fence_refused": result.fence_refused, "seconds": round(result.seconds, 2)}


def shell_run(body: dict[str, object], *, conv: str, dirs: ChatDirs, data_dir: Path, home: Path, opened: Path | None, once: list[Path]) -> Answer:
    ready = prepare(body, conv=conv, dirs=dirs, data_dir=data_dir, home=home, opened=opened, once=once)
    if not isinstance(ready, Prepared):
        return ready
    result = run_fenced(ready.command, ready.scope, timeout=ready.timeout)
    return 200, answer_of(result, ready.command)


def stream_run(ready: Prepared, write: Callable[[bytes], None], gone: Callable[[], bool] = lambda: False) -> None:
    """Run a prepared command and `write` one JSON line per piece of output as it comes, then `{"done": ...}`. When `write` fails the page has left (Stop, a reload):
    the command's process group is killed and nothing more is sent. A silent command writes nothing, so `gone()` (the page closed the connection) is polled too."""
    stop = threading.Event()

    def watch() -> None:
        while not stop.wait(0.3):
            if gone():
                stop.set()

    threading.Thread(target=watch, daemon=True).start()
    events = stream_fenced(ready.command, ready.scope, timeout=ready.timeout, stop=stop)
    try:
        for event in events:
            line = {"text": event.text} if isinstance(event, Chunk) else {"done": answer_of(event, ready.command)}
            try:
                write(json.dumps(line).encode() + b"\n")
            except OSError:
                return
    finally:
        stop.set()
        events.close()
