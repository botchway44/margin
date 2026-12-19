from pathlib import Path
from chatstore import notify_send
from chatstore.notify_send import app_binary, helper_command


def test_app_binary_env_override(tmp_path):
    fake_bin = tmp_path / "Margin"
    fake_bin.touch()
    result = app_binary(env={"MARGIN_APP_BIN": str(fake_bin)})
    assert result == fake_bin


def test_app_binary_env_override_missing_file(tmp_path):
    result = app_binary(env={"MARGIN_APP_BIN": str(tmp_path / "nonexistent")})
    assert result is None


def test_app_binary_no_env_no_apps(tmp_path, monkeypatch):
    monkeypatch.setattr(notify_send, "REPO_ROOT", tmp_path / "checkout")
    monkeypatch.setattr(notify_send, "SYSTEM_APPLICATIONS", tmp_path / "Applications")
    result = app_binary(env={}, home=tmp_path)
    assert result is None


def test_app_binary_env_override_is_directory(tmp_path):
    result = app_binary(env={"MARGIN_APP_BIN": str(tmp_path)})
    assert result is None


def test_helper_command_normal():
    result = helper_command(Path("/some/Margin"), "Title", "Body text", "margin://item/1")
    assert result == ["/some/Margin", "--notify-only", "--title", "Title", "--body", "Body text", "--link", "margin://item/1"]


def test_helper_command_empty_body_and_truncation():
    long_title = "T" * 150
    long_body = "B" * 300
    result = helper_command(Path("/bin/Margin"), long_title, "", "margin://x")
    assert result[3] == "T" * 100  # title truncated to 100
    assert result[5] == "(no report)"  # empty body replaced
    result2 = helper_command(Path("/bin/Margin"), "ok", long_body, "margin://x")
    assert result2[5] == "B" * 200  # body truncated to 200


def _make_app(base):
    binary = base / "Margin.app" / "Contents" / "MacOS" / "Margin"
    binary.parent.mkdir(parents=True)
    binary.touch()
    return binary


def test_app_binary_search_order(tmp_path, monkeypatch):
    checkout, system, home = tmp_path / "checkout", tmp_path / "Applications", tmp_path / "home"
    monkeypatch.setattr(notify_send, "REPO_ROOT", checkout)
    monkeypatch.setattr(notify_send, "SYSTEM_APPLICATIONS", system)
    user_app = _make_app(home / "Applications")
    assert app_binary(env={}, home=home) == user_app
    system_app = _make_app(system)
    assert app_binary(env={}, home=home) == system_app
    build_app = _make_app(checkout / "desktop" / "build")
    assert app_binary(env={}, home=home) == build_app
