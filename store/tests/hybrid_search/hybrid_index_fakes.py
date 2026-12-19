"""Doubles for the indexing slice (C-445 S3): a deterministic embedder that remembers every text it was given, and builders for a store, a notebook and an indexer. No model runs."""

from __future__ import annotations

import hashlib
import threading
from array import array
from collections.abc import Callable
from dataclasses import dataclass, field
from pathlib import Path

from chatstore.chatdirs import ChatDirs
from chatstore.db import Store
from chatstore.hybrid_embedder import EmbeddingUnavailable
from chatstore.hybrid_indexer import HybridIndexer
from chatstore.hybrid_stamp import IndexStamp
from chatstore.hybrid_vectors import normalise
from chatstore.notebook import PRIVATE_PREF, Notebook

DIM = 12


def vector_of(text: str) -> array[float]:
    """A vector made of the words: the same text always gives the same vector, a different word gives a different one."""
    out = [0.0] * DIM
    for word in text.lower().split():
        out[int(hashlib.sha256(word.encode()).hexdigest(), 16) % DIM] += 1.0
    return normalise(out)


class HashEmbedder:
    """`seen` is every text ever given to `embed`: the privacy tests assert a secret is never in it."""

    def __init__(self) -> None:
        self.seen: list[str] = []
        self.calls = 0
        self.closed = 0
        self.fail = ""
        self._lock = threading.Lock()

    def embed(self, texts: list[str]) -> list[array[float]]:
        if self.fail:
            raise EmbeddingUnavailable(self.fail)
        with self._lock:
            self.calls += 1
            self.seen.extend(texts)
        return [vector_of(t) for t in texts]

    def embed_query(self, text: str) -> array[float]:
        return vector_of(text)

    def close(self) -> None:
        self.closed += 1

    def state(self) -> str:
        return "missing" if self.fail else "ready"


@dataclass
class Clock:
    now: float = 1000.0

    def __call__(self) -> float:
        return self.now


def message(i: str, conv: str, text: str, ts: float = 1000.0, role: str = "user", **extra: object) -> dict:
    return {"id": i, "convId": conv, "role": role, "type": "text", "content": text, "timestamp": ts, "parent": None, **extra}


@dataclass
class World:
    store: Store
    notebook: Notebook
    prefs: dict[str, str]
    embedder: HashEmbedder
    indexer: HybridIndexer
    clock: Clock
    idle: list[bool] = field(default_factory=lambda: [True])
    logs: list[str] = field(default_factory=list)
    made: list[int] = field(default_factory=list)  # how many times the embedder factory ran


class Prefs:
    """Anything with .all(): what Notebook and the indexer read."""

    def __init__(self, data: dict[str, str]) -> None:
        self.data = data

    def all(self) -> dict[str, str]:
        return dict(self.data)

    def snapshot(self) -> tuple[dict[str, str], str]:
        return dict(self.data), "ok"


def world(tmp_path: Path, on: bool = False, stamp: IndexStamp | None = None, poll: float = 0.01, private_tool: Callable[[str], bool] = lambda name: name == "mail_read") -> World:
    store = Store(str(tmp_path / "chats.db"))
    prefs: dict[str, str] = {"Margin.hybridSearch": "1"} if on else {}
    notebook = Notebook(ChatDirs.at(tmp_path / "data"), Prefs(prefs), private_tool=private_tool)
    embedder, clock, idle, logs, made = HashEmbedder(), Clock(), [True], [], []

    def make() -> HashEmbedder:
        made.append(1)
        return embedder

    indexer = HybridIndexer(store, notebook.index_file, Prefs(prefs).snapshot, make, stamp or IndexStamp("bge-small", "sha-a"), idle=lambda: idle[0], env={}, log=logs.append, poll=poll)
    return World(store, notebook, prefs, embedder, indexer, clock, idle, logs, made)


def drain(w: World, limit: int = 200) -> int:
    """Run worker steps by hand (no thread) until nothing is left to do now."""
    from chatstore.hybrid_worker import IndexWorker

    worker = IndexWorker(w.indexer.sources, w.embedder, w.indexer.is_private, lambda: w.idle[0], w.logs.append, w.clock)
    steps = 0
    while steps < limit and worker.step():
        steps += 1
    return steps


def private_list(w: World, *convs: str) -> None:
    import json

    w.prefs[PRIVATE_PREF] = json.dumps(list(convs))
    w.indexer.refresh()


def tables(path: Path, names: tuple[str, ...]) -> dict[str, list[tuple]]:
    """Every row of the given tables of an SQLite file, sorted: two states are 'byte-identical' when these are equal."""
    import sqlite3

    db = sqlite3.connect(path)
    try:
        return {n: sorted(db.execute(f"SELECT * FROM {n}").fetchall(), key=repr) for n in names}
    finally:
        db.close()


def put_turn(w: World, conv: str, texts: list[tuple[str, str]], first: int = 1) -> None:
    """Sync a notebook turn: [(role, text)] as messages of one chat."""
    w.notebook.sync(conv, [{"id": f"{conv}-{first + i}", "role": r, "content": t, "timestamp": 1000 + first + i} for i, (r, t) in enumerate(texts)])
