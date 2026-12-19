import plistlib
import time

import pytest

from chatstore.launchagent import Launchd, WatcherError


def test_log_property(tmp_path):
    log_dir = tmp_path / "logs"
    ld = Launchd(log_dir=log_dir)
    assert ld.log == log_dir / "watcher-launchd.log"


def test_install_creates_plist(tmp_path):
    plist_dir = tmp_path / "LaunchAgents"
    log_dir = tmp_path / "logs"
    run_script = tmp_path / "run.sh"
    run_script.touch()

    calls = []

    def fake_run(args):
        calls.append(args)
        return 0, ""

    ld = Launchd(
        run=fake_run,
        uid=501,
        label="com.test.watcher",
        directory=plist_dir,
        run_script=run_script,
        log_dir=log_dir,
        settle=0.0,
    )
    ld.install(settle=0.0)

    plist_file = plist_dir / "com.test.watcher.plist"
    assert plist_file.is_file()

    data = plistlib.loads(plist_file.read_bytes())
    assert data["Label"] == "com.test.watcher"
    assert data["RunAtLoad"] is True
    assert data["KeepAlive"] is True
    assert data["ThrottleInterval"] == 10
    assert data["EnvironmentVariables"]["ONLY"] == "store"

    assert calls[0][0] == "bootout"
    assert calls[1][0] == "bootstrap"


def test_install_raises_on_bootstrap_failure(tmp_path):
    plist_dir = tmp_path / "LaunchAgents"
    log_dir = tmp_path / "logs"
    run_script = tmp_path / "run.sh"
    run_script.touch()

    def fake_run(args):
        if args[0] == "bootstrap":
            return 1, "Service could not be loaded"
        return 0, ""

    ld = Launchd(
        run=fake_run,
        uid=501,
        label="com.test.watcher",
        directory=plist_dir,
        run_script=run_script,
        log_dir=log_dir,
        settle=0.0,
    )
    with pytest.raises(WatcherError, match="could not turn on"):
        ld.install(settle=0.0)

    assert not (plist_dir / "com.test.watcher.plist").exists()


def test_remove_deletes_plist_and_returns_callable(tmp_path):
    plist_dir = tmp_path / "LaunchAgents"
    plist_dir.mkdir()
    plist_file = plist_dir / "com.test.watcher.plist"
    plist_file.write_bytes(b"<plist/>")

    calls = []

    def fake_run(args):
        calls.append(args)
        return 0, ""

    ld = Launchd(
        run=fake_run,
        uid=501,
        label="com.test.watcher",
        directory=plist_dir,
        settle=0.0,
    )
    finish = ld.remove()

    assert not plist_file.exists()
    assert callable(finish)

    finish()
    assert calls == [["bootout", "gui/501/com.test.watcher"]]


def test_remove_when_plist_missing(tmp_path):
    plist_dir = tmp_path / "LaunchAgents"
    plist_dir.mkdir()

    def fake_run(args):
        return 0, ""

    ld = Launchd(
        run=fake_run,
        uid=501,
        label="com.test.watcher",
        directory=plist_dir,
        settle=0.0,
    )
    finish = ld.remove()
    assert callable(finish)


def test_install_blocked_by_macos(tmp_path):
    plist_dir = tmp_path / "LaunchAgents"
    log_dir = tmp_path / "logs"
    log_dir.mkdir(parents=True)
    log_file = log_dir / "watcher-launchd.log"
    run_script = tmp_path / "run.sh"
    run_script.touch()

    def fake_run(args):
        if args[0] == "bootstrap":
            log_file.write_text("Operation not permitted\n")
            return 0, ""
        return 0, ""

    ld = Launchd(
        run=fake_run,
        uid=501,
        label="com.test.watcher",
        directory=plist_dir,
        run_script=run_script,
        log_dir=log_dir,
        settle=0.0,
    )
    with pytest.raises(WatcherError, match="will not let"):
        ld.install(settle=0.0)

    assert not (plist_dir / "com.test.watcher.plist").exists()
