import os
from pathlib import Path
from chatstore.launchagent import plist_dir, launchctl


def test_plist_dir_default(monkeypatch, tmp_path):
    monkeypatch.delenv("MARGIN_WATCHER_DIR", raising=False)
    monkeypatch.setattr(Path, "home", lambda: tmp_path)
    assert plist_dir() == tmp_path / "Library" / "LaunchAgents"


def test_plist_dir_override(monkeypatch, tmp_path):
    custom = tmp_path / "custom_plists"
    monkeypatch.setenv("MARGIN_WATCHER_DIR", str(custom))
    assert plist_dir() == custom


def test_plist_dir_empty_override(monkeypatch, tmp_path):
    monkeypatch.setenv("MARGIN_WATCHER_DIR", "")
    monkeypatch.setattr(Path, "home", lambda: tmp_path)
    assert plist_dir() == tmp_path / "Library" / "LaunchAgents"


def test_launchctl_normal(monkeypatch, tmp_path):
    fake = tmp_path / "fake_launchctl"
    fake.write_text("#!/bin/sh\necho 'state = running'\n")
    fake.chmod(0o755)
    monkeypatch.setenv("MARGIN_WATCHER_LAUNCHCTL", str(fake))
    code, output = launchctl(["print", "gui/501/app.margin.store"])
    assert code == 0
    assert "state = running" in output


def test_launchctl_nonzero_exit(monkeypatch, tmp_path):
    fake = tmp_path / "fake_launchctl"
    fake.write_text("#!/bin/sh\necho 'Could not find service' >&2\nexit 113\n")
    fake.chmod(0o755)
    monkeypatch.setenv("MARGIN_WATCHER_LAUNCHCTL", str(fake))
    code, output = launchctl(["bootout", "gui/501/app.margin.store"])
    assert code == 113
    assert "Could not find service" in output


def test_launchctl_missing_program(monkeypatch):
    monkeypatch.setenv("MARGIN_WATCHER_LAUNCHCTL", "/nonexistent/path/launchctl")
    code, output = launchctl(["list"])
    assert code == 127
    assert isinstance(output, str)
