import os
import pytest
from chatstore.launchagent import WatcherError, label, DEFAULT_LABEL


def test_watcher_error_is_exception():
    err = WatcherError("something went wrong")
    assert isinstance(err, Exception)
    assert str(err) == "something went wrong"


def test_watcher_error_with_empty_message():
    err = WatcherError("")
    assert str(err) == ""


def test_label_returns_default_when_env_not_set(monkeypatch):
    monkeypatch.delenv("MARGIN_WATCHER_LABEL", raising=False)
    assert label() == DEFAULT_LABEL
    assert DEFAULT_LABEL == "app.margin.store"


def test_label_returns_env_override(monkeypatch):
    monkeypatch.setenv("MARGIN_WATCHER_LABEL", "com.custom.label")
    assert label() == "com.custom.label"


def test_label_ignores_empty_env(monkeypatch):
    monkeypatch.setenv("MARGIN_WATCHER_LABEL", "")
    assert label() == DEFAULT_LABEL


def test_watcher_error_message_preserved():
    msg = "macOS could not turn on the background watcher (no reason given). Nothing was installed."
    err = WatcherError(msg)
    assert str(err) == msg
    assert "macOS" in str(err)
