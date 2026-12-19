"""Doubles for slice S4 (C-445): a topic embedder (words that mean the same share an axis, so a hit can be found by meaning alone) and a real HTTP store around it. No model runs."""

from __future__ import annotations

import json
import re
import threading
import time
import urllib.error
import urllib.request
from array import array
from collections.abc import Callable, Iterator
from contextlib import contextmanager
from dataclasses import dataclass
from pathlib import Path

from hybrid_index_fakes import Prefs, message

from chatstore.chatdirs import ChatDirs
from chatstore.db import Store
from chatstore.downloads_api import DownloadManager
from chatstore.hybrid_config import DIMENSION
from chatstore.hybrid_embedder import EmbeddingUnavailable
from chatstore.hybrid_indexer import HybridIndexer, IndexEmbedder
from chatstore.hybrid_stamp import IndexStamp
from chatstore.hybrid_text import QUERY_PREFIX
from chatstore.hybrid_vectors import normalise
from chatstore.notebook import Notebook
from chatstore.server import make_server

TOPICS = {"car": 0, "automobile": 0, "vehicle": 0, "rice": 1, "jollof": 1, "hotel": 2, "lodging": 2, "train": 3, "railway": 3}
WORD = re.compile(r"[a-z]+")


def topic_vector(text: str) -> array[float]:
    out = [0.0] * DIMENSION
    for word in WORD.findall(text.removeprefix(QUERY_PREFIX).lower()):
        if word in TOPICS:
            out[TOPICS[word]] += 1.0
    if not any(out):
        out[100] = 1.0  # a text about nothing known: one neutral direction, never a zero vector
    return normalise(out)


class TopicEmbedder:
    """`fail`: every call raises EmbeddingUnavailable. `boom`: embed_query raises a plain RuntimeError (a bug on the meaning side). `queries` is every question asked."""

    def __init__(self) -> None:
        self.fail = ""
        self.boom = False
        self.fail_documents = False  # documents fail but questions are answered: an index that stays empty
        self.queries: list[str] = []
        self.seen: list[str] = []
        self.closed = 0

    def embed(self, texts: list[str]) -> list[array[float]]:
        if self.fail or self.fail_documents:
            raise EmbeddingUnavailable(self.fail or "documents fail")
        self.seen.extend(texts)
        return [topic_vector(t) for t in texts]

    def embed_query(self, text: str) -> array[float]:
        self.queries.append(text)
        if self.boom:
            raise RuntimeError(text)
        if self.fail:
            raise EmbeddingUnavailable(self.fail)
        return topic_vector(text)

    def close(self) -> None:
        self.closed += 1

    def state(self) -> str:
        return "missing" if self.fail else "ready"


@dataclass
class Rig:
    store: Store
    notebook: Notebook
    indexer: HybridIndexer | None
    prefs: dict[str, str]
    base: str
    log: list[str]

    @property
    def idx(self) -> HybridIndexer:
        assert self.indexer is not None
        return self.indexer

    def get(self, path: str) -> tuple[int, bytes]:
        try:
            with urllib.request.urlopen(self.base + path) as response:
                return response.status, response.read()
        except urllib.error.HTTPError as error:
            return error.code, error.read()

    def json(self, path: str) -> dict:
        code, raw = self.get(path)
        assert code == 200, (code, raw)
        loaded = json.loads(raw)
        assert isinstance(loaded, dict)
        return loaded

    def token(self) -> str:
        request = urllib.request.Request(self.base + "/api/ui-token", headers={"Origin": "http://app.local", "Sec-Fetch-Site": "same-origin"})
        with urllib.request.urlopen(request) as response:
            return str(json.load(response)["token"])

    def post(self, path: str, body: dict | None = None, token: str | None = None) -> tuple[int, dict]:
        """A POST as the app's own page sends it (the page token header and JSON); `token` overrides the real one."""
        headers = {"content-type": "application/json", "x-margin-ui": self.token() if token is None else token}
        request = urllib.request.Request(self.base + path, data=json.dumps(body or {}).encode(), headers=headers, method="POST")
        try:
            with urllib.request.urlopen(request) as response:
                return response.status, json.load(response)
        except urllib.error.HTTPError as error:
            return error.code, json.loads(error.read())

    def put_chat(self, conv: str, turns: list[tuple[str, str]], first_ts: int = 1000, workspace: str | None = None) -> None:
        self.store.put("messages", [message(f"{conv}-{n}", conv, text, first_ts + n, role=role) for n, (role, text) in enumerate(turns)])
        self.store.put("conversations", [{"id": conv, "name": f"chat {conv}", "lastModified": 1, **({"workspaceId": workspace} if workspace else {})}])
        self.notebook.sync(conv, [{"id": f"{conv}-{n}", "role": role, "content": text, "timestamp": first_ts + n} for n, (role, text) in enumerate(turns)])

    def settle(self, seconds: float = 10.0) -> None:
        if self.indexer is None:
            return
        end = time.monotonic() + seconds
        while time.monotonic() < end:
            s = self.indexer.status()
            if s["queued_messages"] == 0 and s["queued_pages"] == 0:
                return
            time.sleep(0.01)
        raise AssertionError(f"the index did not settle: {self.indexer.status()}")


@contextmanager
def rig(
    tmp_path: Path,
    on: bool = True,
    embedder: TopicEmbedder | None = None,
    indexer: bool = True,
    env: dict[str, str] | None = None,
    make: Callable[[], IndexEmbedder | None] | None = None,
    model_file: Callable[[], bool] | None = None,
    downloads: DownloadManager | None = None,
) -> Iterator[Rig]:
    tmp_path.mkdir(parents=True, exist_ok=True)
    store = Store(str(tmp_path / "chats.db"))
    prefs: dict[str, str] = {"Margin.hybridSearch": "1"} if on else {}
    notebook = Notebook(ChatDirs.at(tmp_path / "data"), Prefs(prefs))
    log: list[str] = []
    topic = embedder if embedder is not None else TopicEmbedder()
    built = HybridIndexer(
        store, notebook.index_file, Prefs(prefs).snapshot, make or (lambda: topic), IndexStamp("bge-small", "sha-a"),
        idle=lambda: True, env={} if env is None else env, log=log.append, poll=0.01, model_file=model_file,
    ) if indexer else None
    server = make_server(store, 0, notebook=notebook, chat_dirs=ChatDirs.at(tmp_path / "data"), indexer=built, downloads=downloads, allowed_origins={"http://app.local"})
    threading.Thread(target=server.serve_forever, daemon=True).start()
    if built is not None:
        built.start()
    try:
        yield Rig(store, notebook, built, prefs, f"http://127.0.0.1:{server.server_port}", log)
    finally:
        server.shutdown()
        server.server_close()
        if built is not None:
            built.close()
