import pytest
from chatstore.notebook_rank import rank, snippet


def test_rank_normal():
    pages = {
        1: [("python programming language", 1.0)],
        2: [("java programming language", 1.0)],
        3: [("cooking recipes food", 1.0)],
    }
    result = rank(pages, "python")
    assert len(result) == 1
    assert result[0][0] == 1
    assert result[0][1] > 0


def test_rank_no_match():
    pages = {1: [("hello world", 1.0)]}
    result = rank(pages, "python")
    assert result == []


def test_rank_empty_pages():
    result = rank({}, "python")
    assert result == []


def test_snippet_normal():
    text = "In the beginning of the project we chose python for its simplicity and power."
    result = snippet(text, "python", 40)
    assert "python" in result.lower()


def test_snippet_no_match():
    text = "hello world foo bar baz"
    result = snippet(text, "python", 20)
    # snippet returns text[:width] with whitespace normalised when no query terms match
    assert result == "hello world foo bar"


def test_snippet_empty_text():
    result = snippet("", "python", 40)
    assert result == ""
