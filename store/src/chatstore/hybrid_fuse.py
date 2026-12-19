"""Reciprocal rank fusion of the word search and the meaning search (C-445).

This is a line-for-line copy of the benchmark proxy's fusion (margin-memory-bench, `margin_bench.e2e.rerank.fuse` and
`margin_bench.retrieval.arms_dense.rrf_scores`): k = 60, the first 50 of each list, equal weights. The store has no
dependencies, so it keeps its own copy; tests/hybrid_search/test_hybrid_fuse.py holds the proxy's inputs and outputs
and fails when the two drift apart. Do not "improve" it here: change the benchmark first, then copy.
"""

from __future__ import annotations

RRF_K = 60
FUSE_DEPTH = 50


def rrf_scores(rankings: list[list[int]], k: int = RRF_K, depth: int = FUSE_DEPTH) -> dict[int, float]:
    """A document scores the sum of 1/(k + rank) over the lists that hold it in their first `depth` (rank starts at 1)."""
    score: dict[int, float] = {}
    for ranking in rankings:
        for rank, position in enumerate(ranking[:depth], start=1):
            score[position] = score.get(position, 0.0) + 1.0 / (k + rank)
    return score


def fuse(fts: list[str], dense: list[str], tie: list[str]) -> list[tuple[str, float]]:
    """(key, fused score) best first. A tie goes to the key that comes first in `tie`. Scores past the first 50 of the word search continue as 1/(k + rank)."""
    place = {key: i for i, key in enumerate(tie)}
    score = rrf_scores([[place[k] for k in fts], [place[k] for k in dense]], RRF_K, FUSE_DEPTH)
    fused = sorted(score, key=lambda i: (-score[i], i))
    out = [(tie[i], score[i]) for i in fused]
    seen = {key for key, _ in out}
    out += [(key, 1.0 / (RRF_K + rank)) for rank, key in enumerate(fts, start=1) if key not in seen]
    return out


def tie_sorted(fts: list[str], dense: list[str]) -> list[str]:
    """The notebook route's tie order (the proxy: `sorted({*fts, *dense})`; page keys are zero-padded numbers)."""
    return sorted({*fts, *dense})


def tie_words_first(fts: list[str], dense: list[str]) -> list[str]:
    """The message route's tie order (the proxy: `list(dict.fromkeys([*fts, *dense]))`): the word search wins a tie."""
    return list(dict.fromkeys([*fts, *dense]))
