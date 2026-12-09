"""The background watcher: a macOS LaunchAgent that starts the store at login and starts it again whenever it stops.

launchd is the part of macOS that does this for every login item, so Margin does not run a second watcher of its own.
The agent runs the same command the app uses to start the store (`ONLY=store ./run.sh`). KeepAlive restarts it on ANY
exit; ThrottleInterval 10 keeps a store that dies at once from being restarted more than every 10 seconds.

Turning it on is `launchctl bootstrap gui/<uid> <plist>` and off is `launchctl bootout gui/<uid>/<label>` (the old
load/unload commands are deprecated and are never used). To remove it by hand: docs/WATCHER.md.

Tests never touch the real label or the person's real LaunchAgents folder: MARGIN_WATCHER_LABEL and MARGIN_WATCHER_DIR
(tests only) change them, and MARGIN_WATCHER_LAUNCHCTL (tests only) replaces the `launchctl` program with a fake.
"""

from __future__ import annotations

import os
import plistlib
import subprocess
import sys
import time
from collections.abc import Callable
from dataclasses import dataclass
from pathlib import Path

DEFAULT_LABEL = "app.margin.store"
THROTTLE_SECONDS = 10
NOT_LOADED = (3, 113)  # launchctl's answers for "no such service" (also what bootout says for something not loaded)
REPO_ROOT = Path(__file__).resolve().parents[3]

Runner = Callable[[list[str]], tuple[int, str]]


class WatcherError(Exception):
    """Plain words for the person: why the watcher could not be turned on or off."""


def label() -> str:
    return os.environ.get("MARGIN_WATCHER_LABEL") or DEFAULT_LABEL


_label = label


def plist_dir() -> Path:
    override = os.environ.get("MARGIN_WATCHER_DIR")
    return Path(override) if override else Path.home() / "Library" / "LaunchAgents"


def launchctl(args: list[str]) -> tuple[int, str]:
    program = os.environ.get("MARGIN_WATCHER_LAUNCHCTL") or "launchctl"
    try:
        done = subprocess.run([program, *args], capture_output=True, text=True, timeout=30, check=False)
    except (OSError, subprocess.SubprocessError) as error:
        return 127, str(error)
    return done.returncode, (done.stdout + done.stderr).strip()


def plist_xml(name: str, run_script: Path, log_dir: Path, env: dict[str, str] | None = None) -> bytes:
    return plistlib.dumps({
        "Label": name,
        "ProgramArguments": ["/bin/bash", str(run_script)],
        "EnvironmentVariables": {**(env or {}), "ONLY": "store"},
        "RunAtLoad": True,
        "KeepAlive": True,
        "ThrottleInterval": THROTTLE_SECONDS,
        "StandardOutPath": str(log_dir / "watcher-launchd.log"),
        "StandardErrorPath": str(log_dir / "watcher-launchd.log"),
    })


@dataclass(frozen=True)
class Status:
    supported: bool
    installed: bool
    running: bool
    label: str
    plist: str


class Launchd:
    def __init__(self, run: Runner = launchctl, uid: int | None = None, label: str | None = None, directory: Path | None = None,
                 run_script: Path | None = None, log_dir: Path | None = None, env: dict[str, str] | None = None, settle: float = 4.0) -> None:
        self.settle = settle
        self.run = run
        self.uid = uid if uid is not None else os.getuid()
        self.label = label or _label()
        self.directory = directory or plist_dir()
        self.run_script = run_script or REPO_ROOT / "run.sh"
        self.log_dir = log_dir or Path.home() / ".margin" / "logs"
        self.env = env or {}

    @property
    def plist(self) -> Path:
        return self.directory / f"{self.label}.plist"

    @property
    def domain(self) -> str:
        return f"gui/{self.uid}"

    def status(self) -> Status:
        code, text = self.run(["print", f"{self.domain}/{self.label}"])
        running = code == 0 and ("state = running" in text or "pid =" in text)
        return Status(sys.platform == "darwin" or "MARGIN_WATCHER_LAUNCHCTL" in os.environ, self.plist.is_file(), running, self.label, str(self.plist))

    @property
    def log(self) -> Path:
        return self.log_dir / "watcher-launchd.log"

    def _blocked(self, offset: int) -> bool:
        """True when what launchd printed since `offset` says macOS would not let it read Margin's folder."""
        try:
            with open(self.log, "rb") as handle:
                handle.seek(offset)
                return b"Operation not permitted" in handle.read()
        except OSError:
            return False

    def install(self, settle: float | None = None) -> None:
        self.directory.mkdir(parents=True, exist_ok=True)
        self.log_dir.mkdir(parents=True, exist_ok=True)
        try:
            offset = self.log.stat().st_size
        except OSError:
            offset = 0
        self.plist.write_bytes(plist_xml(self.label, self.run_script, self.log_dir, self.env))
        os.chmod(self.plist, 0o644)
        self.run(["bootout", f"{self.domain}/{self.label}"])  # a copy loaded from before: replaced, never stacked
        code, text = self.run(["bootstrap", self.domain, str(self.plist)])
        if code != 0:
            self.plist.unlink(missing_ok=True)
            raise WatcherError(f"macOS could not turn on the background watcher ({text or 'no reason given'}). Nothing was installed.")
        end = time.time() + (self.settle if settle is None else settle)
        while time.time() < end and not self._blocked(offset):
            time.sleep(0.25)
        if self._blocked(offset):  # macOS lets only an app you approved read Documents, Desktop and Downloads; a login item is not one
            self.remove()()
            raise WatcherError(f"macOS will not let a background login item read Margin's folder ({self.run_script.parent}). Move Margin out of Documents, Desktop and Downloads (the Applications folder works), then turn this on again. Nothing was installed.")

    def remove(self) -> Callable[[], None]:
        """Delete the login item now and return the step that stops the loaded copy.

        The caller runs that step AFTER answering: when this store was started by the watcher, stopping the copy stops the store."""
        self.plist.unlink(missing_ok=True)

        def finish() -> None:
            self.run(["bootout", f"{self.domain}/{self.label}"])

        return finish

    def is_own_job(self) -> bool:
        """True when launchd started the process asking (stopping the job then stops that process)."""
        return os.environ.get("XPC_SERVICE_NAME") == self.label
