"""C-506: an embedding piece the model cannot take is cut, not waited on forever. The real LlamaEmbedder and post_json talk to an in-process server that refuses over-long input the way llama-server does."""

from __future__ import annotations

from pathlib import Path

import pytest
from hybrid_fakes import TokenCapServer
from hybrid_index_fakes import World, message, put_turn, tables, world

from chatstore.hybrid_embedder import (
    EmbeddingUnavailable,
    InputTooLarge,
    LlamaEmbedder,
    post_json,
)
from chatstore.hybrid_fit import MIN_CUT_CHARS, fit, halves
from chatstore.hybrid_stamp import IndexStamp
from chatstore.hybrid_text import PIECE_CHARS, pieces, text_sha
from chatstore.hybrid_worker import BACKOFF, IndexWorker

NORMAL = " ".join("abcdefghij"[i % 10] for i in range(450))  # 899 characters, 450 tokens: fits
DENSE = " ".join(["1;2;3;4;5;6;7;8;9;"] * 47)  # 893 characters, over 800 tokens: the model refuses it
TAIL = "tailwordtailwordtailwordtail"
TEXT = f"{NORMAL} {DENSE} {TAIL}"


def run(w: World, embedder: LlamaEmbedder) -> IndexWorker:
    """Worker steps by hand with the real embedder, until nothing is left to do now."""
    worker = IndexWorker(w.indexer.sources, embedder, w.indexer.is_private, lambda: True, w.logs.append, w.clock, skipped=w.indexer.count_skipped)
    for _ in range(200):
        if not worker.step():
            break
    return worker


def test_the_pieces_of_the_fixture_are_what_the_tests_say() -> None:
    assert pieces(TEXT) == [NORMAL, DENSE, TAIL]


def test_a_token_dense_piece_is_cut_and_the_queue_finishes(tmp_path: Path) -> None:
    server = TokenCapServer()
    w = world(tmp_path)
    w.store.put("messages", [message("m1", "c1", TEXT), message("m2", "c1", "plain words")])
    put_turn(w, "c1", [("user", TEXT)])
    worker = run(w, LlamaEmbedder(server))
    status = w.indexer.status()
    assert not worker.paused
    assert (status["queued_messages"], status["queued_pages"]) == (0, 0)
    assert (status["embedded_messages"], status["embedded_pages"]) == (2, 1)
    left, right = halves(DENSE)
    assert w.indexer.messages.vectors.shas("m1") == [text_sha(p) for p in (NORMAL, left, right, TAIL)]
    assert status["skipped_pieces"] == 0


def test_a_piece_refused_even_when_small_is_skipped_and_the_rest_committed(tmp_path: Path) -> None:
    server = TokenCapServer(cap=20)  # nothing of 100 characters or more of numbers can fit
    w = world(tmp_path)
    text = f"abc {' '.join(['9;8;7;6;5;4;3;'] * 30)} secretmarker"
    w.store.put("messages", [message("m1", "c1", text)])
    worker = run(w, LlamaEmbedder(server))
    status = w.indexer.status()
    assert not worker.paused and status["queued_messages"] == 0
    assert status["skipped_pieces"] >= 1
    assert w.store._db.execute("SELECT COUNT(*) FROM vec_failed").fetchone()[0] == 0
    assert any("skipped" in line and "piece" in line for line in w.logs)
    assert not any("secretmarker" in line or "9;8;7" in line for line in w.logs)
    assert "secretmarker" not in repr(status)


def test_a_bad_piece_in_a_64_piece_request_costs_a_bounded_number_of_requests() -> None:
    server = TokenCapServer()
    texts = [f"plain piece {i}" for i in range(63)]
    texts.insert(40, DENSE)
    result = fit(LlamaEmbedder(server).embed, texts)
    assert result.skipped == 0 and len(result.per_text) == 64
    assert [len(parts) for i, parts in enumerate(result.per_text) if i != 40] == [1] * 63 and len(result.per_text[40]) == 2
    assert len(server.requests) <= 16


@pytest.mark.parametrize("status", (500, 503))
def test_a_failing_server_still_pauses_and_keeps_every_queue(tmp_path: Path, status: int) -> None:
    w = world(tmp_path)
    w.store.put("messages", [message("m1", "c1", TEXT)])
    worker = run(w, LlamaEmbedder(TokenCapServer(status=status)))
    status_now = w.indexer.status()
    assert worker.paused and worker.clock() < worker._retry_at <= worker.clock() + BACKOFF[0]
    assert status_now["queued_messages"] == 1 and status_now["skipped_pieces"] == 0
    assert w.store._db.execute("SELECT COUNT(*) FROM vec_failed").fetchone()[0] == 0


def test_a_closed_port_still_pauses_and_keeps_every_queue(tmp_path: Path) -> None:
    server = TokenCapServer()
    server.close()  # nothing listens on its port any more
    w = world(tmp_path)
    w.store.put("messages", [message("m1", "c1", TEXT)])
    worker = run(w, LlamaEmbedder(server))
    assert worker.paused and w.indexer.status()["queued_messages"] == 1


def test_the_stamp_is_unchanged_and_an_old_index_is_not_re_embedded(tmp_path: Path) -> None:
    assert IndexStamp("m", "s").items() == {
        "model_key": "m", "model_sha256": "s", "dimension": "384", "prefix": "Represent this sentence for searching relevant passages: ",
        "piece_chars": "900", "format": "1", "byte_order": IndexStamp("m", "s").byte_order,
    }
    server = TokenCapServer()
    w = world(tmp_path)
    stamp = IndexStamp("bge-small", "sha-a")
    w.store.put("messages", [message("m1", "c1", "plain words " * 5)])
    for source in w.indexer.sources:
        source.apply_stamp(stamp)
    embedder = LlamaEmbedder(server)
    run(w, embedder)
    before, calls = tables(tmp_path / "chats.db", ("msg_vecs",)), len(server.requests)
    assert [source.apply_stamp(stamp) for source in w.indexer.sources] == [False, False]
    run(w, embedder)
    assert len(server.requests) == calls and tables(tmp_path / "chats.db", ("msg_vecs",)) == before


def test_a_query_too_long_is_embedded_from_its_first_400_characters() -> None:
    server = TokenCapServer()
    embedder = LlamaEmbedder(server)
    question = "1;2;3;4;5;6;7;8;9; " * 40  # 760 characters, over 512 tokens
    assert len(embedder.embed_query(question)) == 384
    assert server.inputs[-1].startswith("Represent this sentence") and len(server.inputs[-1]) <= len("Represent this sentence for searching relevant passages: ") + 400
    tight = LlamaEmbedder(TokenCapServer(cap=20))
    with pytest.raises(EmbeddingUnavailable) as raised:
        tight.embed_query("secretmarker " + question)
    assert "secretmarker" not in str(raised.value) and "1;2;3" not in str(raised.value)


def test_post_json_tells_a_too_long_input_from_any_other_refusal() -> None:
    with pytest.raises(InputTooLarge) as raised:
        post_json(f"{TokenCapServer().url}/v1/embeddings", {"input": [DENSE]}, 5.0)
    assert "max context size" not in str(raised.value) and "1;2;3" not in str(raised.value)
    with pytest.raises(EmbeddingUnavailable) as other:
        post_json(f"{TokenCapServer(status=500).url}/v1/embeddings", {"input": ["a"]}, 5.0)
    assert not isinstance(other.value, InputTooLarge) and "HTTP 500" in str(other.value)


def test_halves_are_deterministic_and_the_piece_cut_is_unchanged() -> None:
    left, right = halves(DENSE)
    assert (left, right) == halves(DENSE) and f"{left} {right}" == DENSE and abs(len(left) - len(right)) < 20
    assert halves("x" * 300) == ("x" * 150, "x" * 150)
    assert len(pieces(TEXT)) == 3 and all(len(p) <= PIECE_CHARS for p in pieces(TEXT)) and MIN_CUT_CHARS == 100
