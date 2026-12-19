from __future__ import annotations

import subprocess
import sys

import pytest

from chatstore.approval_confirm import BUTTON, TEXT, SCRIPT, native_confirm


# ── constants ────────────────────────────────────────────────────────────────


def test_button_value():
    assert BUTTON == "Replace key"


def test_text_content():
    assert "replace this computer's approval key" in TEXT
    assert "press Cancel" in TEXT


def test_script_contains_button_and_text():
    assert BUTTON in SCRIPT
    assert "display dialog" in SCRIPT
    assert "giving up after 120" in SCRIPT


# ── non-darwin platform always returns False ────────────────────────────────


def test_non_darwin_returns_false(monkeypatch):
    monkeypatch.setattr(sys, "platform", "linux")
    assert native_confirm() is False


def test_non_darwin_windows(monkeypatch):
    monkeypatch.setattr(sys, "platform", "win32")
    assert native_confirm() is False


# ── darwin: subprocess result handling ──────────────────────────────────────


def _run_subprocess(monkeypatch, returncode: int, stdout: str, stderr: str = ""):
    """Patch subprocess.run to return a CompletedProcess-like object."""

    class FakeCompleted:
        def __init__(self):
            self.returncode = returncode
            self.stdout = stdout
            self.stderr = stderr

    monkeypatch.setattr(sys, "platform", "darwin")
    monkeypatch.setattr(
        subprocess, "run", lambda *a, **kw: FakeCompleted()
    )


def test_darwin_user_pressed_replace(monkeypatch):
    _run_subprocess(monkeypatch, returncode=0, stdout=f"button returned:{BUTTON}\n")
    assert native_confirm() is True


def test_darwin_user_pressed_cancel(monkeypatch):
    _run_subprocess(monkeypatch, returncode=0, stdout="button returned:Cancel\n")
    assert native_confirm() is False


def test_darwin_timeout_gave_up(monkeypatch):
    _run_subprocess(
        monkeypatch,
        returncode=0,
        stdout=f"button returned:{BUTTON}\ngave up:true\n",
    )
    assert native_confirm() is False


def test_darwin_nonzero_returncode(monkeypatch):
    _run_subprocess(monkeypatch, returncode=1, stdout=f"button returned:{BUTTON}\n")
    assert native_confirm() is False


def test_darwin_empty_stdout(monkeypatch):
    _run_subprocess(monkeypatch, returncode=0, stdout="")
    assert native_confirm() is False


def test_darwin_subprocess_exception_propagates(monkeypatch):
    monkeypatch.setattr(sys, "platform", "darwin")

    def raise_error(*a, **kw):
        raise subprocess.TimeoutExpired(cmd="osascript", timeout=130)

    monkeypatch.setattr(subprocess, "run", raise_error)
    with pytest.raises(subprocess.TimeoutExpired):
        native_confirm()
