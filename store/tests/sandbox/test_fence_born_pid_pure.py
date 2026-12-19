"""A process id that does not exist yet answers 'refused' to every `sandbox_check` question. A process born in that id between two questions must not read as one of this command's
processes (a false 'survivor'): the answers must be allowed, refused, allowed. Fake `sandbox_check` only: nothing real is asked."""

from __future__ import annotations

import ctypes
from collections.abc import Callable
from pathlib import Path

import chatstore.fence_headless as fh


class _Born:
    """Pid 42 does not exist until `born_after` questions (about any file) were asked about it; then it is an unsandboxed process (allowed everywhere)."""

    def __init__(self, born_after: int) -> None:
        self.asked, self.born_after = 0, born_after

    def __call__(self, pid: int, op: bytes, kind: int, path: ctypes.c_char_p) -> int:
        if pid != 42:
            return 0
        self.asked += 1
        return 1 if self.asked <= self.born_after else 0


class _Gone:
    """Pid 42 is an unsandboxed process that ends after `lives` questions; a pid that does not exist answers 'refused' to everything."""

    def __init__(self, lives: int) -> None:
        self.asked, self.lives = 0, lives

    def __call__(self, pid: int, op: bytes, kind: int, path: ctypes.c_char_p) -> int:
        if pid != 42:
            return 0
        self.asked += 1
        return 0 if self.asked <= self.lives else 1


def _survivor(pid: int, op: bytes, kind: int, path: ctypes.c_char_p) -> int:
    """A real process of the command: refuses the probe file, may read the ok file."""
    return int(pid == 42 and b".fence-run" in (path.value or b""))


def _files(tmp_path: Path) -> Path:
    (tmp_path / ".fence-run").touch()
    (tmp_path / ".fence-ok").touch()
    return tmp_path / ".fence-run"


def _newest(probe: Path, check: Callable[..., int]) -> bool:
    ticks = iter(range(10_000))
    return fh.newest_pid_probe(probe, check=check, listpids=lambda: [42], seconds=0.05, clock=lambda: next(ticks) * 0.01)


def test_the_newest_pid_probe_ignores_a_process_born_between_its_questions(tmp_path: Path) -> None:
    probe = _files(tmp_path)
    assert not any(_newest(probe, _Born(after)) for after in (1, 2, 3))


def test_the_newest_pid_probe_still_finds_a_real_survivor(tmp_path: Path) -> None:
    assert _newest(_files(tmp_path), _survivor)


def test_the_scan_ignores_a_process_born_between_its_questions(tmp_path: Path) -> None:
    probe = _files(tmp_path)
    for after in (1, 2, 3):
        assert fh._scan(probe, tmp_path / ".fence-ok", "no-such-marker", _Born(after), lambda: [42]) == set()


def test_the_scan_still_finds_a_real_survivor(tmp_path: Path) -> None:
    probe = _files(tmp_path)
    assert fh._scan(probe, tmp_path / ".fence-ok", "no-such-marker", _survivor, lambda: [42]) == {42}


def test_the_sweep_never_kills_a_process_born_between_its_questions(tmp_path: Path) -> None:
    probe = _files(tmp_path)
    killed: list[int] = []
    for after in (1, 2, 3):
        assert fh.sweep("0123456789abcdef", probe, check=_Born(after), pids=lambda: [42], kill=lambda pid, sig: killed.append(pid)) == 0
    assert killed == []


def test_a_process_that_ends_between_the_questions_is_no_hit(tmp_path: Path) -> None:
    probe = _files(tmp_path)
    for lives in (1, 2):
        assert fh._scan(probe, tmp_path / ".fence-ok", "no-such-marker", _Gone(lives), lambda: [42]) == set()
        assert not _newest(probe, _Gone(lives))
