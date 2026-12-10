import os
import sys
from pathlib import Path

import pytest

from chatstore.launchagent import Launchd, Status


def test_domain_normal():
    ld = Launchd(run=lambda args: (0, ""), uid=501, label="com.test.agent")
    assert ld.domain == "gui/501"


def test_domain_edge_case_uid_zero():
    ld = Launchd(run=lambda args: (0, ""), uid=0, label="com.test.agent")
    assert ld.domain == "gui/0"


def test_plist_path_uses_label_and_directory(tmp_path):
    ld = Launchd(run=lambda args: (0, ""), label="com.test.agent", directory=tmp_path)
    assert ld.plist == tmp_path / "com.test.agent.plist"


def test_status_not_installed(tmp_path, monkeypatch):
    monkeypatch.setenv("MARGIN_WATCHER_LAUNCHCTL", "/usr/bin/true")
    ld = Launchd(run=lambda args: (3, "Could not find service"), label="com.test.agent", directory=tmp_path)
    result = ld.status()
    assert isinstance(result, Status)
    assert result.installed is False
    assert result.running is False
    assert result.label == "com.test.agent"
    assert result.plist == str(tmp_path / "com.test.agent.plist")


def test_status_running(tmp_path, monkeypatch):
    monkeypatch.setenv("MARGIN_WATCHER_LAUNCHCTL", "/usr/bin/true")
    plist_file = tmp_path / "com.test.agent.plist"
    plist_file.write_bytes(b"<plist/>")
    ld = Launchd(run=lambda args: (0, "state = running"), label="com.test.agent", directory=tmp_path)
    result = ld.status()
    assert result.installed is True
    assert result.running is True


def test_status_bad_input_nonzero_exit(tmp_path, monkeypatch):
    monkeypatch.setenv("MARGIN_WATCHER_LAUNCHCTL", "/usr/bin/true")
    ld = Launchd(run=lambda args: (1, "Operation not permitted"), label="com.test.agent", directory=tmp_path)
    result = ld.status()
    assert result.running is False
