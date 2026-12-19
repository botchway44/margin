"""Doubles shared by the download tests (the queue tests and the meaning-search model's): a tiny pinned catalog, a local Range server and a manager wired to them.
They live here, not in a test file, so moving a test file never breaks another one's import."""

from __future__ import annotations

import time
from collections.abc import Callable
from pathlib import Path

import pytest
from fake_hf import FakeHF, blob, sha

from chatstore import downloads, model_catalog
from chatstore.downloads_api import DownloadManager
from chatstore.firstrun_state import FirstRun
from chatstore.model_catalog import CatalogEntry, CatalogFile

MIB = 1 << 20
PLENTY = 10**13


def entry(ident: str, role: str, sizes: list[int], seed: int) -> tuple[CatalogEntry, dict[str, bytes]]:
    names = [f"{ident}.gguf"] if len(sizes) == 1 else [f"{ident}-{n:05d}-of-{len(sizes):05d}.gguf" for n in range(1, len(sizes) + 1)]
    data = {name: blob(seed + i, size) for i, (name, size) in enumerate(zip(names, sizes, strict=True))}
    files = tuple(CatalogFile(name, len(data[name]), sha(data[name])) for name in names)
    return CatalogEntry(ident, ident, role, "alt" if role == "chat" else "summary", "test/repo", "Apache-2.0", 8192, files), data


class World:
    def __init__(self, tmp: Path, monkeypatch: pytest.MonkeyPatch, pace: float = 0.0) -> None:
        self.tmp = tmp
        chat, a = entry("chat", "chat", [5 * MIB], 1)
        shards, b = entry("shards", "chat", [3 * MIB, 3 * MIB, 3 * MIB], 10)
        summary, c = entry("helper", "summary", [3 * MIB], 100)
        self.hf = FakeHF({**a, **b, **c}, pace)
        monkeypatch.setattr(model_catalog, "CATALOG", (chat, shards, summary))
        monkeypatch.setattr(model_catalog, "url", lambda e, name=None: f"{self.hf.base}/{name or e.file}")
        self.free_fn: Callable[[], int] = lambda: PLENTY
        self.managers: list[DownloadManager] = []

    def manager(self, root: Path | None = None, fetch: Callable[..., Path] = downloads.fetch) -> DownloadManager:
        root = root or self.tmp / "data"
        state = FirstRun(root, server_env=root / "server.env")
        m = DownloadManager(root / "models", fetch, free_bytes=lambda: self.free_fn(), state=state)
        self.managers.append(m)
        return m

    def env(self, root: Path | None = None) -> str:
        path = (root or self.tmp / "data") / "server.env"
        return path.read_text() if path.exists() else ""


def until(check: Callable[[], bool], seconds: float = 20) -> None:
    end = time.monotonic() + seconds
    while time.monotonic() < end:
        if check():
            return
        time.sleep(0.01)
    raise AssertionError("timed out")
