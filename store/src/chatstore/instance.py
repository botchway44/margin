"""One store at a time, and a written record of every start (the background watcher's memory).

    <datadir>/store.lock              the running store holds an exclusive flock on this file for as long as it lives
    <datadir>/watcher/store.pid       the pid of the last store that started
    <datadir>/watcher/clean-exit      written when a store stops the normal way; the next start removes it
    <datadir>/watcher/events.jsonl    one JSON line per start: {t, pid, build, reason, previousExit}

WHY THE LOCK: the desktop app (run.sh) and launchd can both want to start the store. The kernel drops a flock when its
process dies, even by `kill -9`, so a crashed store never leaves the lock stuck, and two stores can never run at once.
The file descriptor is not inherited by children (Python's default), so a sandbox or model the store started cannot hold it.

WHY THE EVENTS: nobody can see a self-healing watcher unless it says what it did. A start after a clean stop is a
"clean-restart"; a start after a store that left no clean-exit note is "restarted-after-crash"; the first start in a
folder is "first"; a start after the Mac itself started again (the last store began before the boot) is "login".
"""

from __future__ import annotations

import fcntl
import json
import os
import subprocess
import time
from collections.abc import Callable
from pathlib import Path

DAY = 86400.0
SHOWN_EVENTS = 20
KEEP_EVENTS = 500
REASONS = ("first", "restarted-after-crash", "clean-restart", "login")


class AlreadyRunning(Exception):
    """Another store already holds this data folder."""


class Lock:
    def __init__(self, handle: object, path: Path) -> None:
        self._handle = handle
        self.path = path

    def release(self) -> None:
        handle = self._handle
        if handle is not None and hasattr(handle, "close"):
            handle.close()  # closing the descriptor drops the flock
        self._handle = None


def acquire_lock(folder: Path) -> Lock:
    """Take the store's lock or raise AlreadyRunning with a message a person can read."""
    folder.mkdir(parents=True, exist_ok=True)
    path = folder / "store.lock"
    handle = open(path, "a+")  # noqa: SIM115  held for the life of the store
    try:
        fcntl.flock(handle.fileno(), fcntl.LOCK_EX | fcntl.LOCK_NB)
    except OSError:
        handle.seek(0)
        other = handle.read().strip()
        handle.close()
        raise AlreadyRunning(f"another Margin store is already running with this data folder ({folder})" + (f" (process {other})" if other else "") + ". Nothing was started.") from None
    handle.seek(0)
    handle.truncate()
    handle.write(str(os.getpid()))
    handle.flush()
    return Lock(handle, path)


def boot_time() -> float | None:
    """When this Mac last started (seconds since 1970), or None where it cannot be told."""
    try:
        text = subprocess.run(["sysctl", "-n", "kern.boottime"], capture_output=True, text=True, timeout=5, check=False).stdout
        return float(text.split("sec =")[1].split(",")[0])
    except (OSError, IndexError, ValueError, subprocess.SubprocessError):
        return None


def read_events(folder: Path) -> list[dict]:
    """Every readable event, oldest first. A half-written last line (a crash mid-write) is skipped."""
    path = folder / "watcher" / "events.jsonl"
    out: list[dict] = []
    try:
        lines = path.read_text(encoding="utf-8").splitlines()
    except OSError:
        return out
    for line in lines:
        try:
            event = json.loads(line)
        except json.JSONDecodeError:
            continue
        if isinstance(event, dict) and isinstance(event.get("t"), (int, float)):
            out.append(event)
    return out


class Instance:
    def __init__(self, folder: Path, build: str, clock: Callable[[], float] = time.time, pid: int | None = None, boot_time: float | None = None) -> None:
        self.folder = folder
        self.build = build
        self.clock = clock
        self.pid = pid if pid is not None else os.getpid()
        self.boot_time = boot_time
        self.dir = folder / "watcher"
        self.pid_file = self.dir / "store.pid"
        self.marker = self.dir / "clean-exit"
        self.events_file = self.dir / "events.jsonl"

    def _previous(self) -> tuple[str | None, float | None]:
        """How the store before this one ended ("clean", "crash" or None for no store before), and when it started."""
        try:
            started = self.pid_file.stat().st_mtime
        except OSError:
            return None, None
        return ("clean" if self.marker.exists() else "crash"), started

    def record_start(self) -> dict:
        self.dir.mkdir(parents=True, exist_ok=True)
        previous, previous_started = self._previous()
        boot = self.boot_time
        if previous is None:
            reason = "first"
        elif boot is not None and previous_started is not None and previous_started < boot:
            reason = "login"
        elif previous == "clean":
            reason = "clean-restart"
        else:
            reason = "restarted-after-crash"
        event = {"t": self.clock(), "pid": self.pid, "build": self.build, "reason": reason, "previousExit": previous}
        with self.events_file.open("a", encoding="utf-8") as handle:
            handle.write(json.dumps(event) + "\n")
        self.marker.unlink(missing_ok=True)
        self.pid_file.write_text(str(self.pid), encoding="utf-8")
        os.utime(self.pid_file, (event["t"], event["t"]))  # the file's own time is when this store started: the next start compares it with the boot
        self._trim()
        return event

    def mark_clean_exit(self) -> None:
        try:
            self.dir.mkdir(parents=True, exist_ok=True)
            self.marker.write_text(str(self.clock()), encoding="utf-8")
        except OSError:
            pass  # at worst the next start is reported as a crash

    def _trim(self) -> None:
        events = read_events(self.folder)
        if len(events) > KEEP_EVENTS:
            temp = self.events_file.with_suffix(".tmp")
            temp.write_text("".join(json.dumps(e) + "\n" for e in events[-KEEP_EVENTS:]), encoding="utf-8")
            os.replace(temp, self.events_file)

    def summary(self) -> dict:
        events = read_events(self.folder)
        now = self.clock()
        restarts = [e for e in events if e.get("reason") != "first" and now - float(e["t"]) <= DAY]
        newest_first = list(reversed(events))
        return {"lastStart": newest_first[0] if newest_first else None, "restartCount": len(restarts), "events": newest_first[:SHOWN_EVENTS]}
