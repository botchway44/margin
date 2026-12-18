import pytest
from pathlib import Path
from chatstore.fts_files import FileIndex


@pytest.fixture
def index(tmp_path):
    return FileIndex(tmp_path / "index.db")


def test_search_basic(index):
    index.put("conv1", "1", "hello world", "some other text")
    index.put("conv1", "2", "goodbye", "more text here")
    results = index.search("hello", conv=None, limit=10)
    assert len(results) == 1
    assert results[0]["conv"] == "conv1"
    assert results[0]["key"] == "1"
    assert "score" in results[0]
    assert "snippet" in results[0]


def test_search_filters_by_conv(index):
    index.put("conv1", "1", "python programming", "stuff")
    index.put("conv2", "1", "python scripting", "other stuff")
    results = index.search("python", conv="conv1", limit=10)
    assert len(results) == 1
    assert results[0]["conv"] == "conv1"


def test_search_no_match_returns_empty(index):
    index.put("conv1", "1", "hello world", "text")
    results = index.search("zzznonexistent", conv=None, limit=10)
    assert results == []


def test_search_empty_index_returns_empty(index):
    results = index.search("anything", conv=None, limit=10)
    assert results == []


def test_search_respects_limit(index):
    for i in range(5):
        index.put("conv1", str(i), f"common word {i}", "filler")
    results = index.search("common", conv=None, limit=2)
    assert len(results) == 2


def test_search_empty_text_returns_empty(index):
    index.put("conv1", "1", "hello", "world")
    results = index.search("", conv=None, limit=10)
    assert results == []
