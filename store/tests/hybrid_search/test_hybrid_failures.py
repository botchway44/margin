"""Every dense-side failure leaves the word search's answer alone, and the embedder's own transport is safe (C-445 review fixes 2, 3, 4, 6)."""

from __future__ import annotations

import http.server
import socket
import threading
from array import array
from collections.abc import Iterator
from contextlib import contextmanager
from pathlib import Path

import pytest
from hybrid_fakes import FakeEmbedder, QuickThreadingHTTPServer, fake_llama_server

from chatstore import ondemand
from chatstore.db import Store
from chatstore.hybrid_config import EmbeddingConfig
from chatstore.hybrid_embedder import (
    Embedder,
    EmbeddingUnavailable,
    LlamaEmbedder,
    post_json,
)
from chatstore.hybrid_fuse import tie_words_first
from chatstore.hybrid_search import OnceLog, Scope, hybrid_search
from chatstore.hybrid_server import ManagedServer
from chatstore.hybrid_vectors import MESSAGES, VectorIndex

SECRET = "my secret question about a diagnosis"


def build(tmp_path: Path) -> tuple[Store, VectorIndex]:
    store = Store(str(tmp_path / "chats.db"))
    index = VectorIndex(lambda: store._db, store._lock, MESSAGES)
    index.put("m1", "c1", 1.0, [("s", (1.0, 0.0))])
    return store, index


def ask(index: VectorIndex, embedder: Embedder | None, out: list[str], query: str = SECRET) -> object:
    return hybrid_search(["message|m1"], query, embedder, index, Scope(["c1"]), tie_words_first, lambda k: f"message|{k}", OnceLog(out.append))


def test_an_embedder_that_raises_keyerror_falls_back_and_the_log_never_holds_the_query(tmp_path: Path) -> None:
    _, index = build(tmp_path)
    out: list[str] = []
    assert ask(index, FakeEmbedder({}), out) is None  # the fake raises KeyError for an unknown text: the key is the user's own words
    assert len(out) == 1 and SECRET not in out[0] and "KeyError" in out[0]


def test_a_corrupt_vector_row_does_not_break_the_search(tmp_path: Path) -> None:
    store, index = build(tmp_path)
    store._db.execute("UPDATE msg_vecs SET vec=?", (b"abcde",))  # 5 bytes: not a multiple of the item size
    out: list[str] = []
    got = ask(index, FakeEmbedder({SECRET: (1.0, 0.0)}), out)
    assert got is not None and [k for k, _ in got] == ["message|m1"]  # the corrupt row is skipped, the word hit stays


def test_a_database_error_falls_back_with_a_line(tmp_path: Path) -> None:
    store, index = build(tmp_path)
    store._db.execute("DROP TABLE msg_vecs")
    out: list[str] = []
    assert ask(index, FakeEmbedder({SECRET: (1.0, 0.0)}), out) is None
    assert len(out) == 1 and "OperationalError" in out[0] and SECRET not in out[0]


def test_a_non_finite_query_vector_falls_back(tmp_path: Path) -> None:
    _, index = build(tmp_path)
    out: list[str] = []
    assert ask(index, FakeEmbedder({SECRET: (float("nan"), 0.0)}), out) is None
    assert len(out) == 1


def serve(handler: type[http.server.BaseHTTPRequestHandler]) -> Iterator[int]:
    server = QuickThreadingHTTPServer(("127.0.0.1", 0), handler)
    threading.Thread(target=server.serve_forever, daemon=True).start()
    try:
        yield server.server_port
    finally:
        server.shutdown()
        server.server_close()


@contextmanager
def running(handler: type[http.server.BaseHTTPRequestHandler]) -> Iterator[int]:
    yield from serve(handler)


def test_a_short_body_is_unavailable_not_an_http_exception() -> None:
    class Short(http.server.BaseHTTPRequestHandler):
        def do_POST(self) -> None:
            self.send_response(200)
            self.send_header("content-length", "500")
            self.end_headers()
            self.wfile.write(b"{}")  # then the connection closes: IncompleteRead
            self.wfile.flush()
            self.connection.shutdown(socket.SHUT_RDWR)

        def log_message(self, *a: object) -> None:
            return None

    with running(Short) as port, pytest.raises(EmbeddingUnavailable):
        post_json(f"http://127.0.0.1:{port}/v1/embeddings", {"input": ["a"]}, 2.0)


def test_the_embedder_ignores_proxy_environment_variables(tmp_path: Path) -> None:
    """A query's text must never reach a proxy. A SUBPROCESS starts with http_proxy pointing at a recording local proxy (the module is imported after the
    variables are set, as a real store would be), posts to a local fake server and prints the answer: the answer must arrive and the proxy must see nothing."""
    import subprocess
    import sys

    seen: list[str] = []

    class Proxy(http.server.BaseHTTPRequestHandler):
        def do_POST(self) -> None:
            seen.append(self.path)
            self.send_response(502)
            self.send_header("content-length", "0")
            self.end_headers()

        def log_message(self, *a: object) -> None:
            return None

    class Ok(http.server.BaseHTTPRequestHandler):
        def do_POST(self) -> None:
            body = b'{"ok": true}'
            self.send_response(200)
            self.send_header("content-length", str(len(body)))
            self.end_headers()
            self.wfile.write(body)

        def log_message(self, *a: object) -> None:
            return None

    with running(Proxy) as proxy_port, running(Ok) as port:
        env = {"PATH": "/usr/bin:/bin"}
        for name in ("http_proxy", "HTTP_PROXY", "all_proxy", "ALL_PROXY"):
            env[name] = f"http://127.0.0.1:{proxy_port}"
        code = f"from chatstore.hybrid_embedder import post_json; print(post_json('http://127.0.0.1:{port}/v1/embeddings', {{'input': ['a']}}, 5.0))"
        done = subprocess.run([sys.executable, "-I", "-c", code], capture_output=True, text=True, env=env, cwd=tmp_path, timeout=60, check=False)
    assert done.stdout.strip() == "{'ok': True}", done.stderr
    assert seen == []


def test_the_query_cache_survives_many_threads() -> None:
    from chatstore import hybrid_embedder

    vec = [1.0] + [0.0] * 383

    class Server:
        ready = True

        def check(self) -> None:
            return None

        def warm(self) -> None:
            return None

        @contextmanager
        def use(self, start: bool = True) -> Iterator[str]:
            yield "http://127.0.0.1:1"

        def close(self) -> None:
            return None

    embedder = LlamaEmbedder(Server(), post=lambda u, b, t: {"data": [{"index": 0, "embedding": vec}]})
    failures: list[BaseException] = []

    def hammer(offset: int) -> None:
        try:
            for i in range(hybrid_embedder.QUERY_CACHE * 3):
                embedder.embed_query(f"q{(i * 7 + offset) % 700}")
        except BaseException as error:  # noqa: BLE001
            failures.append(error)

    threads = [threading.Thread(target=hammer, args=(n,)) for n in range(8)]
    for t in threads:
        t.start()
    for t in threads:
        t.join(60)
    assert failures == []
    assert len(embedder._queries) <= hybrid_embedder.QUERY_CACHE


def test_a_refused_port_while_starting_is_unavailable_not_a_value_error(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    import subprocess

    model = tmp_path / "m.gguf"
    model.write_bytes(b"weights")
    monkeypatch.setattr(ondemand, "free_port", lambda: 8123)
    monkeypatch.setattr(subprocess, "Popen", lambda *a, **k: pytest.fail("a process was started on a live port"))
    managed = ManagedServer(EmbeddingConfig(llama_server=fake_llama_server(tmp_path), model_path=model))
    with pytest.raises(EmbeddingUnavailable, match="8123"):
        LlamaEmbedder(managed).embed(["hello"])




@pytest.mark.parametrize("error", (OverflowError("x" + SECRET), AttributeError(SECRET), RuntimeError(SECRET), TypeError(SECRET), KeyError(SECRET)))
def test_any_exception_from_the_dense_side_falls_back_and_the_log_has_only_its_class(tmp_path: Path, error: Exception) -> None:
    class Raising:
        def embed(self, texts: list[str]) -> list[array[float]]:
            raise error

        def embed_query(self, text: str) -> array[float]:
            raise error

    _, index = build(tmp_path)
    out: list[str] = []
    assert ask(index, Raising(), out) is None
    assert len(out) == 1 and type(error).__name__ in out[0] and SECRET not in out[0]


def test_a_key_lookup_that_fails_after_the_search_falls_back_too(tmp_path: Path) -> None:
    """In the routes a page can be deleted between the vector search and the key lookup."""
    _, index = build(tmp_path)
    out: list[str] = []

    def gone(key: object) -> str:
        raise KeyError(SECRET)

    got = hybrid_search(["message|m1"], SECRET, FakeEmbedder({SECRET: (1.0, 0.0)}), index, Scope(["c1"]), tie_words_first, gone, OnceLog(out.append))
    assert got is None and len(out) == 1 and SECRET not in out[0] and "KeyError" in out[0]


def test_a_tie_function_that_fails_falls_back(tmp_path: Path) -> None:
    _, index = build(tmp_path)
    out: list[str] = []

    def bad(fts: list[str], dense: list[str]) -> list[str]:
        return []  # a tie order that holds no keys: fuse raises KeyError

    got = hybrid_search(["message|m1"], SECRET, FakeEmbedder({SECRET: (1.0, 0.0)}), index, Scope(["c1"]), bad, lambda k: f"message|{k}", OnceLog(out.append))
    assert got is None and len(out) == 1
