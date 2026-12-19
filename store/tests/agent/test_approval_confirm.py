"""The native yes for replacing the key. osascript is faked: no dialog is ever shown by these tests."""

import subprocess
import sys

import pytest

from chatstore import approval_confirm


def fake(monkeypatch: pytest.MonkeyPatch, returncode: int, stdout: str) -> list[list[str]]:
    seen: list[list[str]] = []

    def run(cmd: list[str], **kwargs: object) -> subprocess.CompletedProcess[str]:
        seen.append(cmd)
        return subprocess.CompletedProcess(cmd, returncode, stdout, "")

    monkeypatch.setattr(sys, "platform", "darwin")
    monkeypatch.setattr(approval_confirm.subprocess, "run", run)
    return seen


def test_pressing_replace_is_a_yes(monkeypatch: pytest.MonkeyPatch) -> None:
    seen = fake(monkeypatch, 0, "button returned:Replace key, gave up:false\n")
    assert approval_confirm.native_confirm() is True
    assert seen[0][0] == "osascript" and "Replace key" in seen[0][2]


@pytest.mark.parametrize("returncode,out", [(1, ""), (0, "button returned:Cancel, gave up:false"), (0, "button returned:Replace key, gave up:true"), (0, "")])
def test_cancel_timeout_and_silence_are_a_no(monkeypatch: pytest.MonkeyPatch, returncode: int, out: str) -> None:
    fake(monkeypatch, returncode, out)
    assert approval_confirm.native_confirm() is False


def test_not_a_mac_is_a_no(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(sys, "platform", "linux")
    assert approval_confirm.native_confirm() is False
