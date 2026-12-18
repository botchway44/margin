import pytest
from chatstore.fts import score_of, ranking


def test_score_of_normal_negative_rank():
    # bm25 is negative; score_of negates and rounds to 3 decimals
    assert score_of(-2.5) == 2.5


def test_score_of_floor():
    # When bm25 is very close to zero (or positive), floor is 0.001
    assert score_of(0.0) == 0.001
    assert score_of(-0.0001) == 0.001


def test_score_of_rounding():
    # Rounds to 3 decimal places
    assert score_of(-1.23456) == 1.235


def test_ranking_contains_bm25():
    result = ranking()
    assert "bm25(docs_fts)" in result


def test_ranking_contains_user_weight():
    result = ranking()
    assert "3.0" in result
    assert "role='user'" in result


def test_ranking_is_deterministic():
    assert ranking() == ranking()
