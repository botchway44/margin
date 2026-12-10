import plistlib
from pathlib import Path

import pytest

from chatstore.launchagent import plist_xml, Status, THROTTLE_SECONDS


def test_plist_xml_normal(tmp_path):
    script = tmp_path / "run.sh"
    log_dir = tmp_path / "logs"
    result = plist_xml("com.test.label", script, log_dir)
    parsed = plistlib.loads(result)
    assert parsed["Label"] == "com.test.label"
    assert parsed["ProgramArguments"] == ["/bin/bash", str(script)]
    assert parsed["RunAtLoad"] is True
    assert parsed["KeepAlive"] is True
    assert parsed["ThrottleInterval"] == THROTTLE_SECONDS
    assert parsed["StandardOutPath"] == str(log_dir / "watcher-launchd.log")
    assert parsed["StandardErrorPath"] == str(log_dir / "watcher-launchd.log")
    assert parsed["EnvironmentVariables"] == {"ONLY": "store"}


def test_plist_xml_with_env(tmp_path):
    script = tmp_path / "run.sh"
    log_dir = tmp_path / "logs"
    result = plist_xml("my.label", script, log_dir, env={"FOO": "bar", "ONLY": "wrong"})
    parsed = plistlib.loads(result)
    assert parsed["EnvironmentVariables"]["FOO"] == "bar"
    assert parsed["EnvironmentVariables"]["ONLY"] == "store"


def test_plist_xml_empty_env(tmp_path):
    script = tmp_path / "run.sh"
    log_dir = tmp_path / "logs"
    result = plist_xml("x", script, log_dir, env={})
    parsed = plistlib.loads(result)
    assert parsed["EnvironmentVariables"] == {"ONLY": "store"}


def test_status_fields():
    s = Status(supported=True, installed=True, running=False, label="app.margin.store", plist="/tmp/app.margin.store.plist")
    assert s.supported is True
    assert s.installed is True
    assert s.running is False
    assert s.label == "app.margin.store"
    assert s.plist == "/tmp/app.margin.store.plist"


def test_status_frozen():
    s = Status(supported=False, installed=False, running=False, label="x", plist="/y")
    with pytest.raises(AttributeError):
        s.running = True  # type: ignore[misc]


def test_status_bad_input():
    with pytest.raises(TypeError):
        Status(supported=True)  # missing required fields
