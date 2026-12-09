"""The watcher against REAL launchd (macOS only). Skipped unless MARGIN_REAL_LAUNCHD=1.

It installs a TEMPORARY agent (label app.margin.store.test<pid>) with a throwaway data folder and a free port (never 8124),
kills the store with `kill -9`, and proves launchd brought a new one back within 30 seconds with a 'restarted-after-crash'
event. It removes the agent and the plist at the end and checks nothing with that label is left in `launchctl list`.
"""

import json
import os
import shutil
import signal
import socket
import subprocess
import sys
import time
import urllib.request
from pathlib import Path

import pytest

from chatstore.instance import read_events
from chatstore.launchagent import REPO_ROOT, Launchd, WatcherError

pytestmark = pytest.mark.skipif(sys.platform != "darwin" or os.environ.get("MARGIN_REAL_LAUNCHD") != "1", reason="real launchd test: set MARGIN_REAL_LAUNCHD=1 on a Mac")


def free_port() -> int:
    with socket.socket() as s:
        s.bind(("127.0.0.1", 0))
        return s.getsockname()[1]


def health(port: int) -> dict | None:
    try:
        with urllib.request.urlopen(f"http://127.0.0.1:{port}/health", timeout=2) as r:
            return json.load(r)
    except OSError:
        return None


def wait_for(check, seconds: float):
    end = time.time() + seconds
    while time.time() < end:
        value = check()
        if value:
            return value
        time.sleep(0.5)
    return None


def store_pid(data: Path) -> int | None:
    try:
        return int((data / "watcher" / "store.pid").read_text())
    except (OSError, ValueError):
        return None


def copy_of_the_app(dest: Path) -> Path:
    """The files run.sh needs, in a folder macOS lets a login item read (the repo may sit in Documents, which it blocks)."""
    shutil.copytree(REPO_ROOT / "store", dest / "store", ignore=shutil.ignore_patterns(".venv", "__pycache__", "tests", ".pytest_cache", ".basedpyright*"))
    shutil.copytree(REPO_ROOT / "scripts", dest / "scripts")
    shutil.copy(REPO_ROOT / "run.sh", dest / "run.sh")
    return dest / "run.sh"


def test_a_blocked_folder_is_reported_and_nothing_is_left(tmp_path: Path) -> None:
    protected = any(part in REPO_ROOT.parts for part in ("Documents", "Desktop", "Downloads"))
    if not protected:
        pytest.skip("this checkout is not in a folder macOS protects")
    label = f"app.margin.store.test{os.getpid()}b"
    agent = Launchd(label=label, directory=tmp_path / "agents", run_script=REPO_ROOT / "run.sh", log_dir=tmp_path / "logs", env={"MARGIN_DATA_DIR": str(tmp_path / "d"), "STORE_PORT": str(free_port())})
    try:
        with pytest.raises(WatcherError, match="Move Margin out of Documents"):
            agent.install()
    finally:
        agent.remove()()
    assert label not in subprocess.run(["launchctl", "list"], capture_output=True, text=True).stdout
    assert not agent.plist.exists()


def test_launchd_brings_a_killed_store_back(tmp_path: Path) -> None:
    label = f"app.margin.store.test{os.getpid()}"
    port = free_port()
    assert port != 8124
    data = tmp_path / "data"
    data.mkdir()
    agent = Launchd(label=label, directory=tmp_path / "agents", run_script=copy_of_the_app(tmp_path / "app"), log_dir=tmp_path / "logs",
                    env={"MARGIN_DATA_DIR": str(data), "STORE_PORT": str(port), "SUMMARIZER": "0", "MARGIN_WATCHER_LABEL": label, "MARGIN_WATCHER_DIR": str(tmp_path / "agents"), "STORE_EXTRA_ARGS": f"--no-sandbox --traces-url="})
    try:
        agent.install()
        assert agent.status().installed
        assert wait_for(lambda: health(port), 90), "the store did not come up under launchd"
        first_pid = wait_for(lambda: store_pid(data), 5)
        assert first_pid and first_pid != os.getpid()
        assert [e["reason"] for e in read_events(data)] == ["first"]
        os.kill(first_pid, signal.SIGKILL)
        started = time.time()
        back = wait_for(lambda: (p := store_pid(data)) and p != first_pid and health(port) and p, 30)
        assert back, f"launchd did not bring the store back within 30s (logs in {tmp_path / 'logs'})"
        print(f"store back after {time.time() - started:.1f}s, pid {first_pid} -> {back}")
        events = read_events(data)
        assert events[-1]["reason"] == "restarted-after-crash" and events[-1]["previousExit"] == "crash" and events[-1]["pid"] == back
        assert agent.status().running
        told = json.loads((data / "schedule" / "updates.json").read_text())
        assert any(u["title"] == "The store restarted itself" for u in told)  # the person finds out in the app, unprompted
    finally:
        agent.remove()()
        agent.plist.unlink(missing_ok=True)
        wait_for(lambda: health(port) is None, 20)
        pid = store_pid(data)
        if pid:
            try:
                os.kill(pid, signal.SIGKILL)
            except OSError:
                pass
    listed = subprocess.run(["launchctl", "list"], capture_output=True, text=True).stdout
    assert label not in listed
    assert not agent.plist.exists()
