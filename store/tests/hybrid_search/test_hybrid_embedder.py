"""The embedding process and its fallbacks (C-445 S2). A fake llama-server script and fake transports stand in for the model: no real model ever runs."""

from __future__ import annotations

import hashlib
import http.server
import subprocess
import threading
from collections.abc import Iterator
from contextlib import contextmanager
from pathlib import Path

import pytest
from hybrid_fakes import FakeClock, QuickThreadingHTTPServer, fake_llama_server

from chatstore import hybrid_server
from chatstore.hybrid_config import EmbeddingConfig, search_enabled
from chatstore.hybrid_embedder import (
    EmbeddingUnavailable,
    LivePortRefused,
    LlamaEmbedder,
    RowRejected,
    post_json,
    refuse_live_port,
)
from chatstore.hybrid_server import (
    EMBEDDING_ARGS,
    FixedServer,
    ManagedServer,
    build_embedder,
)

VEC = [1.0] + [0.0] * 383


def reply(n: int) -> dict[str, object]:
    return {"data": [{"index": i, "embedding": VEC} for i in range(n)]}


class StubServer:
    def __init__(self, ready: bool = True, missing: bool = False) -> None:
        self._ready, self.missing, self.warmed = ready, missing, 0

    def check(self) -> None:
        if self.missing:
            raise EmbeddingUnavailable("the embedding model file is missing")

    @property
    def ready(self) -> bool:
        return self._ready

    def warm(self) -> None:
        self.warmed += 1

    @contextmanager
    def use(self, start: bool = True) -> Iterator[str]:
        yield "http://127.0.0.1:1"


def test_the_feature_is_off_by_default_and_the_switches_decide() -> None:
    assert search_enabled(None, {}) is False and search_enabled("0", {}) is False
    assert search_enabled("1", {}) is True
    assert search_enabled(None, {"MARGIN_SEARCH": "hybrid"}) is True
    assert search_enabled("1", {"MARGIN_SEARCH": "fts"}) is False  # fts forces off over the pref
    assert search_enabled("0", {"MARGIN_SEARCH": "hybrid"}) is True


def test_off_means_no_server_object_and_no_process(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    def boom(*a: object, **k: object) -> None:
        pytest.fail("a process or a server object was made while the feature is off")

    monkeypatch.setattr(subprocess, "Popen", boom)
    monkeypatch.setattr(hybrid_server, "OnDemandServer", boom)
    config = EmbeddingConfig(llama_server=fake_llama_server(tmp_path), model_path=tmp_path / "m.gguf", pid_path=tmp_path / "e.pid")
    assert build_embedder(False, config) is None
    assert not (tmp_path / "e.pid").exists()


def test_the_server_is_cpu_only_on_loopback_with_a_600_second_idle_stop(tmp_path: Path) -> None:
    assert EMBEDDING_ARGS[:4] == ("--embedding", "-ngl", "0", "-t") and "--host" in EMBEDDING_ARGS
    assert "99" not in EMBEDDING_ARGS
    managed = ManagedServer(EmbeddingConfig(model_path=tmp_path / "m.gguf"))
    assert managed.server.idle_seconds == 600 and managed.server.extra_args == EMBEDDING_ARGS


@pytest.mark.parametrize("port", (8123, 8124, 6026, 8888))
def test_a_live_port_is_refused(port: int, tmp_path: Path) -> None:
    with pytest.raises(LivePortRefused):
        refuse_live_port(port)
    with pytest.raises(EmbeddingUnavailable):
        FixedServer(f"http://127.0.0.1:{port}")
    seen: list[int] = []
    managed = ManagedServer(EmbeddingConfig(model_path=tmp_path / "m.gguf"), on_port=seen.append)
    with pytest.raises(LivePortRefused):  # the port OnDemandServer picked is checked before the process is started
        assert managed.server.on_port is not None
        managed.server.on_port(port)
    assert seen == []


def test_a_non_loopback_url_is_refused() -> None:
    with pytest.raises(EmbeddingUnavailable):
        FixedServer("http://example.com:9000")


def test_the_missing_model_file_means_unavailable_and_no_process(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(subprocess, "Popen", lambda *a, **k: pytest.fail("started a process for a missing model"))
    embedder = LlamaEmbedder(ManagedServer(EmbeddingConfig(llama_server=fake_llama_server(tmp_path), model_path=tmp_path / "absent.gguf")))
    with pytest.raises(EmbeddingUnavailable, match="missing"):
        embedder.embed_query("hello")
    with pytest.raises(EmbeddingUnavailable, match="missing"):
        embedder.embed(["hello"])


def test_a_model_file_with_the_wrong_checksum_is_refused(tmp_path: Path) -> None:
    model = tmp_path / "m.gguf"
    model.write_bytes(b"not the model")
    embedder = LlamaEmbedder(ManagedServer(EmbeddingConfig(llama_server=fake_llama_server(tmp_path), model_path=model, model_sha256="0" * 64)))
    with pytest.raises(EmbeddingUnavailable, match="checksum"):
        embedder.embed_query("hello")


def test_with_wait_zero_a_cold_query_answers_unavailable_and_warms_it_for_the_next(tmp_path: Path) -> None:
    model = tmp_path / "m.gguf"
    model.write_bytes(b"weights")
    config = EmbeddingConfig(llama_server=fake_llama_server(tmp_path), model_path=model, model_sha256=hashlib.sha256(b"weights").hexdigest(), idle_seconds=600, pid_path=tmp_path / "e.pid")
    managed = ManagedServer(config)
    embedder = LlamaEmbedder(managed, start_wait=0.0)
    try:
        with pytest.raises(EmbeddingUnavailable, match="starting"):
            embedder.embed_query("hello")  # never waits for a cold start
        for _ in range(600):
            if managed.ready:
                break
            threading.Event().wait(0.1)
        assert managed.ready
        vector = embedder.embed_query("hello")  # the fake server answers a 384 vector
        assert len(vector) == 384 and vector[0] == pytest.approx(1.0)
        assert len(embedder.embed(["a", "b"])) == 2
    finally:
        managed.close()
    assert not managed.ready


def test_a_server_that_errors_means_unavailable(tmp_path: Path) -> None:
    model = tmp_path / "m.gguf"
    model.write_bytes(b"weights")
    managed = ManagedServer(EmbeddingConfig(llama_server=fake_llama_server(tmp_path, "error"), model_path=model))
    embedder = LlamaEmbedder(managed)
    try:
        with pytest.raises(EmbeddingUnavailable):
            embedder.embed(["hello"])  # a document batch starts the server and gets a 500
    finally:
        managed.close()


def test_a_server_that_fails_to_start_means_unavailable(tmp_path: Path) -> None:
    model = tmp_path / "m.gguf"
    model.write_bytes(b"weights")
    embedder = LlamaEmbedder(ManagedServer(EmbeddingConfig(llama_server=str(tmp_path / "no-such-binary"), model_path=model)))
    with pytest.raises(EmbeddingUnavailable, match="could not start"):
        embedder.embed(["hello"])


def test_a_query_that_takes_more_than_two_seconds_is_unavailable_by_the_fake_clock() -> None:
    clock = FakeClock()

    def slow(url: str, body: dict[str, object], timeout: float) -> object:
        assert timeout == 2.0  # the transport is also told the budget
        clock.advance(2.5)
        return reply(1)

    embedder = LlamaEmbedder(StubServer(), post=slow, clock=clock)
    with pytest.raises(EmbeddingUnavailable, match="2.5 s"):
        embedder.embed_query("hello")


def test_a_query_inside_the_budget_is_cached() -> None:
    clock = FakeClock()
    calls: list[dict[str, object]] = []

    def quick(url: str, body: dict[str, object], timeout: float) -> object:
        calls.append(body)
        clock.advance(1.9)
        return reply(1)

    embedder = LlamaEmbedder(StubServer(), post=quick, clock=clock)
    assert len(embedder.embed_query("hello")) == 384
    embedder.embed_query("hello")
    assert len(calls) == 1 and str(calls[0]["input"]) == "['Represent this sentence for searching relevant passages: hello']"


def test_documents_get_no_prefix() -> None:
    seen: list[object] = []
    LlamaEmbedder(StubServer(), post=lambda u, b, t: (seen.append(b["input"]), reply(2))[1]).embed(["one", "two"])
    assert seen == [["one", "two"]]


@pytest.mark.parametrize("bad", ({"data": []}, {"data": [{"index": 5, "embedding": VEC}]}, "text", {"data": [{"embedding": VEC}]}))
def test_a_reply_that_is_not_a_vector_per_text_is_unavailable(bad: object) -> None:
    with pytest.raises(EmbeddingUnavailable):
        LlamaEmbedder(StubServer(), post=lambda u, b, t: bad).embed_query("hello")


@pytest.mark.parametrize("vector", ([1.0, 2.0], [float("nan")] * 384, [float("inf")] * 384))
def test_one_unusable_vector_is_a_row_fault_not_an_unavailable_model(vector: list[float]) -> None:
    """The server answered; this text's vector is wrong. The worker retries rows alone for it (RowRejected), it does not pause for it."""
    with pytest.raises(RowRejected):
        LlamaEmbedder(StubServer(), post=lambda u, b, t: {"data": [{"index": 0, "embedding": vector}]}).embed_query("hello")


def test_a_real_socket_that_never_answers_times_out_as_unavailable() -> None:
    class Hang(http.server.BaseHTTPRequestHandler):
        def do_POST(self) -> None:
            threading.Event().wait(2)

        def log_message(self, *a: object) -> None:
            return None

    server = QuickThreadingHTTPServer(("127.0.0.1", 0), Hang)
    threading.Thread(target=server.serve_forever, daemon=True).start()
    try:
        with pytest.raises(EmbeddingUnavailable):
            post_json(f"http://127.0.0.1:{server.server_port}/v1/embeddings", {"input": ["a"]}, 0.2)
    finally:
        server.shutdown()
        server.server_close()


class ColdServer(StubServer):
    """Becomes ready after `comes_up` seconds of the fake clock; counts the starts asked for."""

    def __init__(self, clock: FakeClock, comes_up: float | None) -> None:
        super().__init__(ready=False)
        self.clock, self.comes_up, self.t0 = clock, comes_up, clock()

    @property
    def ready(self) -> bool:
        return self.comes_up is not None and self.clock() - self.t0 >= self.comes_up


def waiting(server: ColdServer, clock: FakeClock, wait: float) -> LlamaEmbedder:
    def quick(url: str, body: dict[str, object], timeout: float) -> object:
        clock.advance(0.004)
        return reply(1)

    return LlamaEmbedder(server, post=quick, clock=clock, sleep=clock.advance, start_wait=wait)


def test_a_cold_query_waits_for_the_start_and_then_succeeds() -> None:
    clock = FakeClock()
    server = ColdServer(clock, comes_up=1.5)
    assert len(waiting(server, clock, 5.0).embed_query("hello")) == 384
    assert server.warmed >= 1 and 1.5 <= clock() - server.t0 < 2.0  # it waited about the start time, not the whole limit


def test_a_cold_query_falls_back_after_the_limit_with_one_log_line() -> None:
    clock = FakeClock()
    server = ColdServer(clock, comes_up=None)  # never comes up
    embedder = waiting(server, clock, 5.0)
    with pytest.raises(EmbeddingUnavailable, match="starting") as caught:
        embedder.embed_query("hello")
    assert 5.0 <= clock() - server.t0 < 5.5
    from chatstore.hybrid_search import OnceLog

    out: list[str] = []
    log = OnceLog(out.append, clock)
    for _ in range(3):
        log.off_for_this_query(str(caught.value))
    assert len(out) == 1


def test_wait_zero_keeps_the_old_immediate_fallback_and_still_warms() -> None:
    clock = FakeClock()
    server = ColdServer(clock, comes_up=0.5)
    with pytest.raises(EmbeddingUnavailable, match="starting"):
        waiting(server, clock, 0.0).embed_query("hello")
    assert clock() == server.t0 and server.warmed == 1  # no waiting at all


def test_the_two_second_budget_starts_after_the_wait() -> None:
    clock = FakeClock()
    server = ColdServer(clock, comes_up=3.0)

    def slow(url: str, body: dict[str, object], timeout: float) -> object:
        clock.advance(2.5)
        return reply(1)

    embedder = LlamaEmbedder(server, post=slow, clock=clock, sleep=clock.advance, start_wait=5.0)
    with pytest.raises(EmbeddingUnavailable, match="2.5 s"):  # 3 s of waiting is not charged to the query, 2.5 s of embedding is
        embedder.embed_query("hello")


def test_a_start_that_failed_ends_the_wait_early() -> None:
    clock = FakeClock()

    class Failing(ColdServer):
        def check(self) -> None:
            if clock() - self.t0 >= 0.5:
                raise EmbeddingUnavailable("the embedding server could not start: boom")

    server = Failing(clock, comes_up=None)
    with pytest.raises(EmbeddingUnavailable, match="boom"):
        waiting(server, clock, 5.0).embed_query("hello")
    assert clock() - server.t0 < 1.0


def test_two_concurrent_cold_queries_start_one_server(tmp_path: Path) -> None:
    model = tmp_path / "m.gguf"
    model.write_bytes(b"weights")
    managed = ManagedServer(EmbeddingConfig(llama_server=fake_llama_server(tmp_path), model_path=model, pid_path=tmp_path / "e.pid"))
    embedder = LlamaEmbedder(managed, start_wait=60.0)
    results: list[object] = []

    def ask() -> None:
        try:
            results.append(len(embedder.embed_query("hello")))
        except EmbeddingUnavailable as error:
            results.append(error)

    threads = [threading.Thread(target=ask), threading.Thread(target=ask)]
    try:
        for t in threads:
            t.start()
        for t in threads:
            t.join(120)
        assert results == [384, 384]  # both waited on the same start and both were answered
        assert managed.server.starts == 1
    finally:
        managed.close()


def test_the_start_wait_setting() -> None:
    from chatstore.hybrid_config import start_wait_from_env

    assert start_wait_from_env({}) == 5.0
    assert start_wait_from_env({"MARGIN_SEARCH_START_WAIT": "2.5"}) == 2.5
    assert start_wait_from_env({"MARGIN_SEARCH_START_WAIT": "0"}) == 0.0
    assert start_wait_from_env({"MARGIN_SEARCH_START_WAIT": "-3"}) == 0.0  # the floor
    assert start_wait_from_env({"MARGIN_SEARCH_START_WAIT": "soon"}) == 5.0


def slow_managed(tmp_path: Path) -> ManagedServer:
    model = tmp_path / "m.gguf"
    model.write_bytes(b"weights")
    return ManagedServer(EmbeddingConfig(llama_server=fake_llama_server(tmp_path, "slow"), model_path=model, pid_path=tmp_path / "e.pid"))


def test_the_real_server_class_bounds_the_wait_when_the_model_loads_slowly(tmp_path: Path) -> None:
    """A fake server that listens only after 3 s, start_wait 0.5: the query answers 'starting' within 1.5 s (it never blocks behind the start)."""
    import time

    managed = slow_managed(tmp_path)
    embedder = LlamaEmbedder(managed, start_wait=0.5)
    try:
        began = time.monotonic()
        with pytest.raises(EmbeddingUnavailable, match="starting"):
            embedder.embed_query("hello")
        assert time.monotonic() - began < 1.5
        assert not managed.ready  # a launched process that does not answer yet is not ready
    finally:
        managed.close()


def test_a_start_that_finishes_after_the_limit_is_reused_by_the_next_query(tmp_path: Path) -> None:
    import time

    managed = slow_managed(tmp_path)
    embedder = LlamaEmbedder(managed, start_wait=0.2)
    try:
        with pytest.raises(EmbeddingUnavailable, match="starting"):
            embedder.embed_query("hello")
        end = time.monotonic() + 120
        while not managed.ready and time.monotonic() < end:
            time.sleep(0.1)
        assert len(embedder.embed_query("hello")) == 384
        assert managed.server.starts == 1  # the late start served the next query; no second process
    finally:
        managed.close()


def test_a_dead_process_is_not_ready_again(tmp_path: Path) -> None:
    managed = slow_managed(tmp_path)
    managed._up = True  # it had come up once
    assert not managed.ready  # but no process is running now
    assert managed._up is False


def test_the_query_path_never_starts_a_process_even_when_it_stopped_after_the_ready_check(tmp_path: Path) -> None:
    """The model idles out between `ready` and `use`: the query answers unavailable; it must not launch llama-server on the query thread."""
    managed = slow_managed(tmp_path)
    managed.__class__ = type("Racy", (ManagedServer,), {"ready": property(lambda self: True)})
    embedder = LlamaEmbedder(managed, start_wait=0.0)
    try:
        with pytest.raises(EmbeddingUnavailable, match="not running"):
            embedder.embed_query("hello")
        assert managed.server.starts == 0 and not managed.server.running
    finally:
        managed.close()


def test_the_start_wait_env_reaches_the_embedder_and_is_capped(monkeypatch: pytest.MonkeyPatch, tmp_path: Path) -> None:
    monkeypatch.setenv("MARGIN_SEARCH_START_WAIT", "2.5")
    config = EmbeddingConfig(url="http://127.0.0.1:45999")
    assert config.start_wait == 2.5
    embedder = build_embedder(True, config)
    assert embedder is not None and embedder.start_wait == 2.5
    monkeypatch.setenv("MARGIN_SEARCH_START_WAIT", "9999")
    capped = build_embedder(True, EmbeddingConfig(url="http://127.0.0.1:45999"))
    assert capped is not None and capped.start_wait == 30.0  # never longer than the server's own start timeout
    monkeypatch.setenv("MARGIN_SEARCH_START_WAIT", "0")
    managed = build_embedder(True, EmbeddingConfig(model_path=tmp_path / "m.gguf"))
    assert managed is not None and managed.start_wait == 0.0


def test_close_reaches_the_child_process(tmp_path: Path) -> None:
    model = tmp_path / "m.gguf"
    model.write_bytes(b"weights")
    managed = ManagedServer(EmbeddingConfig(llama_server=fake_llama_server(tmp_path), model_path=model, pid_path=tmp_path / "e.pid"))
    embedder = LlamaEmbedder(managed)
    assert len(embedder.embed(["hello"])) == 1 and managed.server.running
    embedder.close()
    assert not managed.server.running
    fixed = build_embedder(True, EmbeddingConfig(url="http://127.0.0.1:45999"))
    assert fixed is not None
    fixed.close()  # a no-op


def test_a_huge_integer_in_the_reply_is_a_row_fault_not_an_overflow() -> None:
    huge = 10**400
    bad = {"data": [{"index": 0, "embedding": [huge] + [0.0] * 383}]}
    with pytest.raises(RowRejected):
        LlamaEmbedder(StubServer(), post=lambda u, b, t: bad).embed_query("hello")
