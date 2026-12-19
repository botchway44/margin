"""Test safety net for the headless sweep: while a test runs, the sweep may only look at processes THIS test process started (its descendants) or orphans of a few test programs.
Without it a sweep that matched too much would SIGKILL the owner's own sandboxed apps (a dry run once listed 135 of them). Use `restrict_sweep(monkeypatch)` in an autouse fixture."""

from __future__ import annotations

import os
import subprocess

import pytest

import chatstore.fence_headless as fh

SAFE_COMM = {"python3", "Python", "python3.12", "python3.13", "python3.14", "sleep", "zsh", "sh", "bash", "perl", "nohup", "yes", "cat", "ruby", "script", "dd"}


def _table() -> dict[int, tuple[int, int, str]]:
    out = subprocess.run(["/bin/ps", "-axo", "pid=,ppid=,uid=,comm="], capture_output=True, text=True, check=False).stdout
    rows: dict[int, tuple[int, int, str]] = {}
    for line in out.splitlines():
        parts = line.split(None, 3)
        if len(parts) == 4 and parts[0].isdigit() and parts[1].isdigit() and parts[2].isdigit():
            rows[int(parts[0])] = (int(parts[1]), int(parts[2]), os.path.basename(parts[3].strip()))
    return rows


def candidate_pids() -> list[int]:
    """Same-uid processes that descend from this process, or orphans (parent 1) running a test program."""
    me = os.getpid()
    rows = _table()
    keep: list[int] = []
    for pid, (ppid, uid, comm) in rows.items():
        if uid != os.getuid() or pid == me:
            continue
        parent, hops, mine = ppid, 0, False
        while parent > 1 and hops < 50:
            if parent == me:
                mine = True
                break
            parent = rows.get(parent, (1, 0, ""))[0]
            hops += 1
        if mine or (ppid == 1 and comm in SAFE_COMM):
            keep.append(pid)
    return keep


def restrict_sweep(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(fh, "_pids", candidate_pids)
