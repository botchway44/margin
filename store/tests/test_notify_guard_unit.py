import json
import os
import tempfile
from pathlib import Path

import pytest

from chatstore.notify_guard import suppressed, fallback_for, SWITCHES, LOG_NAME


# ── suppressed ──────────────────────────────────────────────────────────────


def test_suppressed_no_env_vars(tmp_path: Path) -> None:
    """With an empty env and a non-temp home, suppression is off."""
    # tmp_path lives under the system temp dir, so we need a home that is NOT
    # under the system temp directory to test the "no suppression" path.
    real_home = Path("/opt/margin_data")
    assert suppressed(real_home, env={}) is False


def test_suppressed_env_var_sets(tmp_path: Path) -> None:
    """Any of the three switches being truthy causes suppression."""
    for switch in SWITCHES:
        assert suppressed(tmp_path, env={switch: "1"}) is True


def test_suppressed_env_var_empty_string(tmp_path: Path) -> None:
    """An empty-string value is falsy, so it does NOT suppress."""
    # Use a home that is NOT under the system temp dir so only the env var matters.
    real_home = Path("/opt/margin_data")
    assert suppressed(real_home, env={SWITCHES[0]: ""}) is False


def test_suppressed_home_is_temp_dir() -> None:
    """When home equals the system temp directory, suppression is on."""
    temp = Path(tempfile.gettempdir()).resolve()
    assert suppressed(temp, env={}) is True


def test_suppressed_home_under_temp_dir() -> None:
    """When home is a subdirectory of the system temp directory, suppression is on."""
    temp = Path(tempfile.gettempdir()).resolve()
    sub = temp / "some_test_data"
    sub.mkdir(parents=True, exist_ok=True)
    assert suppressed(sub, env={}) is True


def test_suppressed_defaults_to_os_environ(monkeypatch: pytest.MonkeyPatch, tmp_path: Path) -> None:
    """When env is None the function reads os.environ."""
    monkeypatch.setenv("MARGIN_NO_NOTIFY", "yes")
    assert suppressed(tmp_path) is True


# ── fallback_for: real send path ────────────────────────────────────────────


def test_fallback_for_sends_when_not_suppressed(tmp_path: Path) -> None:
    """When suppression is off, the real send function is called."""
    calls: list[tuple[str, str, str]] = []

    def send(title: str, body: str, link: str) -> None:
        calls.append((title, body, link))

    # Use a home that is NOT under the system temp dir so suppression is off.
    real_home = Path("/opt/margin_data")
    notify = fallback_for(real_home, send, env={})
    notify("Hello", "World", "http://example.com")

    assert calls == [("Hello", "World", "http://example.com")]


def test_fallback_for_send_default_link(tmp_path: Path) -> None:
    """The link argument defaults to empty string."""
    calls: list[tuple[str, str, str]] = []

    def send(title: str, body: str, link: str) -> None:
        calls.append((title, body, link))

    real_home = Path("/opt/margin_data")
    notify = fallback_for(real_home, send, env={})
    notify("T", "B")

    assert calls == [("T", "B", "")]


# ── fallback_for: suppressed / log path ─────────────────────────────────────


def test_fallback_for_suppressed_writes_log(tmp_path: Path) -> None:
    """When suppressed, a JSON line is appended to the log file."""
    home = tmp_path / "data"
    notify = fallback_for(home, lambda t, b, l: None, env={"MARGIN_NO_NOTIFY": "1"})
    notify("Title", "Body", "link1")

    log_file = home / LOG_NAME
    assert log_file.exists()
    entry = json.loads(log_file.read_text(encoding="utf-8").strip())
    assert entry["title"] == "Title"
    assert entry["body"] == "Body"
    assert entry["link"] == "link1"
    assert isinstance(entry["time"], float)


def test_fallback_for_suppressed_appends(tmp_path: Path) -> None:
    """Multiple suppressed notifications accumulate in the log."""
    home = tmp_path / "data"
    notify = fallback_for(home, lambda t, b, l: None, env={"MARGIN_TEST_OFFSCREEN": "1"})
    notify("A", "B1", "")
    notify("C", "D1", "")

    lines = (home / LOG_NAME).read_text(encoding="utf-8").strip().splitlines()
    assert len(lines) == 2
    assert json.loads(lines[0])["title"] == "A"
    assert json.loads(lines[1])["title"] == "C"


def test_fallback_for_suppressed_does_not_call_send(tmp_path: Path) -> None:
    """The real send function is never invoked when suppressed."""
    called = False

    def send(title: str, body: str, link: str) -> None:
        nonlocal called
        called = True

    notify = fallback_for(tmp_path, send, env={"PYTEST_CURRENT_TEST": "test"})
    notify("X", "Y", "Z")

    assert called is False


def test_fallback_for_suppressed_creates_home_dir(tmp_path: Path) -> None:
    """The home directory is created if it does not already exist."""
    home = tmp_path / "deep" / "nested" / "data"
    assert not home.exists()
    notify = fallback_for(home, lambda t, b, l: None, env={"MARGIN_NO_NOTIFY": "1"})
    notify("T", "B", "")
    assert home.is_dir()


def test_fallback_for_suppressed_swallows_oserror(tmp_path: Path) -> None:
    """If writing the log fails with OSError, the exception is swallowed."""
    # Point home at a path where mkdir will fail (a file exists at that path).
    blocker = tmp_path / "blocker"
    blocker.write_text("I am a file")
    home = blocker / "subdir"  # cannot mkdir under a file

    notify = fallback_for(home, lambda t, b, l: None, env={"MARGIN_NO_NOTIFY": "1"})
    # Should not raise
    notify("T", "B", "")
