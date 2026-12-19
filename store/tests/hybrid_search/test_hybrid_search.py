"""`hybrid_search`: fusion over a vector index with a fake embedder, and every fallback to the word search (C-445 S1+S2)."""

from __future__ import annotations

from pathlib import Path

from hybrid_fakes import FakeClock, FakeEmbedder

from chatstore.db import Store
from chatstore.hybrid_fuse import fuse, tie_words_first
from chatstore.hybrid_search import OnceLog, Scope, hybrid_search
from chatstore.hybrid_text import QUERY_PREFIX
from chatstore.hybrid_vectors import MESSAGES, VectorIndex

QUERY = "alpha"
VECTORS = {"alpha": (1.0, 0.0)}


def build(tmp_path: Path) -> VectorIndex:
    store = Store(str(tmp_path / "chats.db"))
    index = VectorIndex(lambda: store._db, store._lock, MESSAGES)
    for key, conv, vec in (("m1", "c1", (1.0, 0.0)), ("m2", "c1", (0.9, 0.4358898943540674)), ("m3", "c1", (0.8, 0.6)), ("m4", "c1", (0.6, 0.8)), ("m5", "c1", (0.0, 1.0)), ("x", "c9", (1.0, 0.0))):
        index.put(key, conv, 1.0, [("s", vec)])
    return index


def lines() -> tuple[list[str], OnceLog, FakeClock]:
    out: list[str] = []
    clock = FakeClock()
    return out, OnceLog(out.append, clock), clock


def call(index: VectorIndex, embedder: FakeEmbedder | None, log: OnceLog, fts: list[str]) -> list[tuple[str, float]] | None:
    return hybrid_search(fts, QUERY, embedder, index, Scope(["c1"]), tie_words_first, lambda k: f"message|{k}", log)


def test_the_fused_order_equals_the_proxys_on_the_same_inputs(tmp_path: Path) -> None:
    """The proxy's hand-worked message case: words [m4, m2, chat c2], meaning order m1..m5 (cos 1, .9, .8, .6, 0): m2, m4, m1, c2, m3, m5."""
    index = build(tmp_path)
    _, log, _ = lines()
    got = call(index, FakeEmbedder({QUERY: (1.0, 0.0)}), log, ["message|m4", "message|m2", "chat|c2"])
    expect = fuse(["message|m4", "message|m2", "chat|c2"], [f"message|m{i}" for i in (1, 2, 3, 4, 5)], tie_words_first(["message|m4", "message|m2", "chat|c2"], [f"message|m{i}" for i in (1, 2, 3, 4, 5)]))
    assert got == expect
    assert [k for k, _ in got] == ["message|m2", "message|m4", "message|m1", "chat|c2", "message|m3", "message|m5"]
    assert "message|x" not in [k for k, _ in got]  # another chat never reaches this scope


def test_off_returns_none_without_a_log_line(tmp_path: Path) -> None:
    out, log, _ = lines()
    assert call(build(tmp_path), None, log, ["message|m1"]) is None
    assert out == []


def test_an_unavailable_embedder_falls_back_with_one_rate_limited_line(tmp_path: Path) -> None:
    out, log, clock = lines()
    index = build(tmp_path)
    broken = FakeEmbedder({}, fail="the embedding model file is missing")
    for _ in range(5):
        assert call(index, broken, log, ["message|m1"]) is None
    assert out == ["chatstore: hybrid search off for this query (the embedding model file is missing); words only"]
    clock.advance(61)
    call(index, broken, log, ["message|m1"])
    assert len(out) == 2  # once a minute per reason


def test_different_reasons_each_get_their_line_and_digits_do_not_make_new_reasons(tmp_path: Path) -> None:
    out, log, _ = lines()
    index = build(tmp_path)
    for reason in ("the query took 2.5 s to embed", "the query took 3.1 s to embed", "model missing"):
        call(index, FakeEmbedder({}, fail=reason), log, [])
    assert len(out) == 2


def test_an_empty_meaning_index_still_answers(tmp_path: Path) -> None:
    store = Store(str(tmp_path / "chats.db"))
    index = VectorIndex(lambda: store._db, store._lock, MESSAGES)
    _, log, _ = lines()
    got = call(index, FakeEmbedder({QUERY: (1.0, 0.0)}), log, ["message|a", "message|b"])
    assert got is not None and [k for k, _ in got] == ["message|a", "message|b"]


def test_the_query_prefix_is_the_models() -> None:
    assert QUERY_PREFIX == "Represent this sentence for searching relevant passages: "
