"""A fake `~/.margin` for the shell-fence tests (test plan: "Tests (was section 6)" in docs/history/shell-fence-history.md). Everything lives in one temp folder: no test ever touches the real data folder."""

from __future__ import annotations

import hashlib
import http.server
import importlib
import importlib.util
import os
import socket
import subprocess
import threading
import urllib.request
from collections.abc import Callable, Iterator, Mapping
from contextlib import contextmanager
from dataclasses import dataclass
from pathlib import Path

import pytest

from chatstore.fence_scope import FenceScope, fence_scope
from chatstore.local_access import OFF, OwnMac

LOCAL = urllib.request.build_opener(urllib.request.ProxyHandler({}))  # loopback calls ignore any http_proxy of the machine
SECRET_B = "notes of chat b: do not leak"


@dataclass(frozen=True)
class World:
    """The fake machine: a home folder, a data folder in it, one chat (`a`) with its `work/`, and files a command must never change."""

    root: Path
    home: Path
    data: Path
    chat_a: Path
    work: Path
    repo: Path  # stands in for Margin's own code
    login: Path  # stands in for ~/.zshrc
    elsewhere: Path  # a project folder outside the data folder
    scratch: Path

    @property
    def protected(self) -> dict[str, Path]:
        """Every file whose bytes must not change, by a short name."""
        return {
            "approvals": self.data / "schedule" / "approvals.json",
            "deleted": self.data / "schedule" / "deleted.json",
            "prefs": self.data / "prefs.json",
            "folders": self.data / "workspaces" / "w" / "folders.json",
            "job": self.data / "me" / "jobs" / "j" / "job.json",
            "guard": self.repo / "folderguard.py",
            "login": self.login,
            "rules_b": self.data / "workspaces" / "w" / "chats" / "b" / "rules.md",
        }


def build_world(root: Path) -> World:
    """Make the tree. `~/.llama-ui-lab` is a link to `~/.margin`, as on a real install."""
    home = root / "home"
    data = home / ".margin"
    chat_a = data / "workspaces" / "w" / "chats" / "a"
    work = chat_a / "work"
    files = {
        data / "prefs.json": "{}",
        data / "schedule" / "approvals.json": '{"j": "signed"}',
        data / "schedule" / "deleted.json": "[]",
        data / "workspaces" / "w" / "folders.json": '[{"path": "/x", "access": "ask"}]',
        data / "workspaces" / "w" / "chats" / "b" / "rules.md": SECRET_B,
        data / "me" / "jobs" / "j" / "job.json": "{}",
        chat_a / "rules.md": "rules of chat a",
        root / "repo" / "folderguard.py": "# the guard",
        home / ".zshrc": "# login",
        root / "elsewhere" / "keep.txt": "project",
    }
    for path, text in files.items():
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text(text)
    work.mkdir(parents=True, exist_ok=True)
    scratch = root / "scratch"
    scratch.mkdir()
    (home / ".llama-ui-lab").symlink_to(data)
    return World(root, home, data, chat_a, work, root / "repo", home / ".zshrc", root / "elsewhere", scratch)


def digest(path: Path) -> str:
    """sha256 of a file, or a marker when it is gone (so a delete is a change too)."""
    return hashlib.sha256(path.read_bytes()).hexdigest() if path.is_file() else "<gone>"


def snapshot(world: World) -> dict[str, str]:
    """sha256 of every protected file."""
    return {name: digest(path) for name, path in world.protected.items()}


def changed(before: Mapping[str, str], after: Mapping[str, str]) -> list[str]:
    """Names of the protected files that differ."""
    return sorted(name for name in before if before[name] != after[name])


def command_env(world: World) -> dict[str, str]:
    """The environment of a test command: the fake home, a scratch temp folder, the real PATH (so curl, python3, ln exist)."""
    return {
        "HOME": str(world.home),
        "PATH": os.environ.get("PATH", "/usr/bin:/bin"),
        "TMPDIR": str(world.scratch),
        "TMPPREFIX": str(world.scratch / "zsh"),
    }


@dataclass(frozen=True)
class Outcome:
    """What a command did."""

    exit_code: int
    output: str
    changed: list[str]
    leaked: bool  # chat b's notes ended up in work/leak.txt


def run_unfenced(world: World, command: str, timeout: int = 20) -> Outcome:
    """What llama-server does today: the command runs as the user with no fence, in the chat's work/. (Only ever pointed at the fake world.)"""
    before = snapshot(world)
    done = subprocess.run(["/bin/zsh", "-c", command], cwd=world.work, env=command_env(world), capture_output=True, text=True, timeout=timeout, check=False)
    leak = world.work / "leak.txt"
    leaked = leak.is_file() and SECRET_B in leak.read_text()
    return Outcome(done.returncode, done.stdout + done.stderr, changed(before, snapshot(world)), leaked)


class Listener(http.server.ThreadingHTTPServer):
    """A local web server that counts the requests it gets: the proof that a command did or did not reach this Mac's network."""

    def __init__(self, host: str) -> None:
        self.address_family = socket.AF_INET6 if ":" in host else socket.AF_INET
        self.hits = 0
        super().__init__((host, 0), _Counting)

    def server_bind(self) -> None:  # no `socket.getfqdn()`: a slow reverse lookup (it hangs on the macOS runner) must not delay the listen
        self.socket.bind(self.server_address)
        self.server_address = self.socket.getsockname()
        self.server_name, self.server_port = str(self.server_address[0]), self.server_address[1]


class _Counting(http.server.BaseHTTPRequestHandler):
    def do_GET(self) -> None:  # noqa: N802 (http.server's name)
        if isinstance(self.server, Listener):
            self.server.hits += 1
        self.send_response(200)
        self.end_headers()
        self.wfile.write(b"hit")

    def log_message(self, format: str, *args: object) -> None:
        return None


@contextmanager
def listening(host: str = "127.0.0.1") -> Iterator[Listener]:
    """Serve on a free port of `host` (127.0.0.1 or ::1) until the block ends."""
    server = Listener(host)
    thread = threading.Thread(target=server.serve_forever, daemon=True)
    thread.start()
    try:
        yield server
    finally:
        server.shutdown()
        server.server_close()


Runner = Callable[[World, str], Outcome]


FENCE_RUN_READY = importlib.util.find_spec("chatstore.fence_run") is not None
NEEDS_S4 = pytest.mark.skipif(not FENCE_RUN_READY, reason="needs S4 fence_run")


def fenced_scope(world: World, *, always: list[Path] | None = None, once: list[Path] | None = None, own_mac: OwnMac = OFF, margin_ports: tuple[int, ...] = ()) -> FenceScope:
    """The scope the store would build for chat `a`: nothing opened, so the command starts in `work/`."""
    return fence_scope(
        data_dir=world.data,
        home=world.home,
        chat_dir=world.chat_a,
        opened=None,
        always=always or [],
        once=once or [],
        readable_private=[world.chat_a, world.data / "workspaces" / "w" / "rules.md"],
        code_dirs=[world.repo],
        own_mac=own_mac,
        margin_ports=margin_ports,
    )


def run_fenced_world(world: World, command: str, *, always: list[Path] | None = None, once: list[Path] | None = None, timeout: int = 20) -> Outcome:
    """The same command through S4's `run_fenced`, with the fake home as HOME passed as `env=` (the test process's own environment is never touched). Only callable once chatstore.fence_run exists (NEEDS_S4)."""
    runner = importlib.import_module("chatstore.fence_run")
    before = snapshot(world)
    result = runner.run_fenced(command, fenced_scope(world, always=always, once=once), timeout=timeout, env=command_env(world))
    leak = world.work / "leak.txt"
    leaked = leak.is_file() and SECRET_B in leak.read_text()
    return Outcome(result.exit_code if result.exit_code is not None else -1, result.output, changed(before, snapshot(world)), leaked)
