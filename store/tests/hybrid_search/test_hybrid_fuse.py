"""The store's fusion equals the benchmark proxy's on the proxy's own inputs (C-445 S1).

fixtures/proxy_fuse.json holds inputs and the outputs `margin_bench.e2e.rerank.fuse` produced for them (RRF k=60, first 50 of each list, equal weights), including the
two hand-worked cases of the proxy's own test_hybrid.py. Nothing is imported from the private repository.
"""

from __future__ import annotations

import json

import pytest
from repo_paths import TESTS

from chatstore import hybrid_fuse
from chatstore.hybrid_fuse import fuse, tie_sorted, tie_words_first

CASES = json.loads((TESTS / "hybrid_search" / "fixtures" / "proxy_fuse.json").read_text())["cases"]
TIES = {"sorted": tie_sorted, "words_first": tie_words_first}


@pytest.mark.parametrize("case", CASES, ids=[c["name"] for c in CASES])
def test_fused_order_and_scores_equal_the_proxys(case: dict) -> None:
    got = fuse(case["fts"], case["dense"], TIES[case["tie"]](case["fts"], case["dense"]))
    assert [k for k, _ in got] == [k for k, _ in case["expected"]]
    assert [s for _, s in got] == [s for _, s in case["expected"]]  # exactly equal, not approximately


def test_the_constants_are_the_benchmarks() -> None:
    assert (hybrid_fuse.RRF_K, hybrid_fuse.FUSE_DEPTH) == (60, 50)


def test_hand_worked_notebook_numbers() -> None:
    """words [3, 1], meaning [1, 2, 3, 4]: page 1 = 1/61 + 1/62, page 3 = 1/61 + 1/63, page 2 = 1/62, page 4 = 1/64."""
    k = lambda n: f"{n:09d}"
    got = fuse([k(3), k(1)], [k(1), k(2), k(3), k(4)], tie_sorted([k(3), k(1)], [k(1), k(2), k(3), k(4)]))
    assert [key for key, _ in got] == [k(1), k(3), k(2), k(4)]
    assert got[0][1] == pytest.approx(1 / 61 + 1 / 62)
    assert got[1][1] == pytest.approx(1 / 61 + 1 / 63)


def test_words_hits_past_depth_keep_scoring_and_dense_past_depth_is_dropped() -> None:
    words = [f"w{i}" for i in range(60)]
    meaning = [f"d{i}" for i in range(60)]
    got = fuse(words, meaning, tie_words_first(words, meaning))
    keys = [k for k, _ in got]
    assert "w55" in keys and dict(got)["w55"] == pytest.approx(1 / 116)  # rank 56, past the first 50: still 1/(k + rank)
    assert "d55" not in keys  # a meaning hit past the first 50 is not scored at all


def test_a_tie_goes_to_the_words_list_on_the_message_route_and_to_the_smaller_key_on_the_notebook_route() -> None:
    assert [k for k, _ in fuse(["b"], ["a"], tie_words_first(["b"], ["a"]))] == ["b", "a"]
    assert [k for k, _ in fuse(["b"], ["a"], tie_sorted(["b"], ["a"]))] == ["a", "b"]
