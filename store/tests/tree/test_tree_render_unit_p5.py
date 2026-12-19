import pytest
from chatstore.tree_render import _counts, manifest_line
from chatstore.limits import MANIFEST_LINE_CHARS


def test_counts_both_singular():
    assert _counts({"decisions": 1, "actions": 1}) == "   [1 decision, 1 action]"


def test_counts_both_plural():
    assert _counts({"decisions": 3, "actions": 12}) == "   [3 decisions, 12 actions]"


def test_counts_empty():
    assert _counts({}) == ""


def test_manifest_line_normal():
    item = {
        "id": "n9",
        "kind": "node",
        "from": 1733731320000,
        "to": 1733733600000,
        "title": "Some title here",
        "decisions": 3,
        "actions": 12,
    }
    result = manifest_line(item)
    assert "n9" in result
    assert "Some title here" in result
    assert "[3 decisions, 12 actions]" in result
    assert len(result) <= MANIFEST_LINE_CHARS


def test_manifest_line_long_title_truncated():
    item = {
        "id": "n1",
        "kind": "node",
        "from": 0,
        "to": 0,
        "title": "A" * 500,
        "decisions": 0,
        "actions": 0,
    }
    result = manifest_line(item)
    assert len(result) <= MANIFEST_LINE_CHARS
    assert "…" in result


def test_manifest_line_bad_input_missing_keys():
    item = {
        "id": "g1",
        "kind": "group",
        "from": 0,
        "to": 0,
        "title": "Group title",
        "children": [],
    }
    result = manifest_line(item)
    assert "g1" in result
    assert "Group title" in result
