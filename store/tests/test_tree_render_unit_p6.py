import pytest
from chatstore.tree_render import manifest_text
from chatstore.limits import MANIFEST_MAX_LINES


def _node(id: str = "n1", title: str = "Setup", from_ts: int = 0, to_ts: int = 0,
          decisions: int = 0, actions: int = 0) -> dict:
    return {
        "id": id,
        "kind": "node",
        "title": title,
        "from": from_ts,
        "to": to_ts,
        "decisions": decisions,
        "actions": actions,
        "children": [],
    }


def test_manifest_text_empty():
    assert manifest_text([]) == ""


def test_manifest_text_normal():
    items = [
        _node("n1", "First topic", decisions=2, actions=5),
        _node("n2", "Second topic", actions=3),
    ]
    result = manifest_text(items)
    assert "Earlier parts of this chat" in result
    assert "n1" in result
    assert "n2" in result
    assert "First topic" in result
    assert "2 decisions" in result
    assert "5 actions" in result
    assert "How to use them:" in result


def test_manifest_text_truncates_when_too_many():
    items = [_node(f"n{i}", f"Topic {i}") for i in range(MANIFEST_MAX_LINES + 5)]
    result = manifest_text(items)
    assert "older parts are not listed" in result
    # The first 5 items should be dropped
    assert "Topic 0" not in result
    # The last item should be present
    assert f"Topic {MANIFEST_MAX_LINES + 4}" in result


def test_manifest_text_group_with_children():
    item = {
        "id": "g1",
        "kind": "group",
        "title": "A group",
        "from": 0,
        "to": 0,
        "decisions": 0,
        "actions": 0,
        "children": ["n1", "n2", "n3"],
    }
    result = manifest_text([item])
    assert "(n1 to n3)" in result
    assert "g1" in result


def test_manifest_text_missing_keys_uses_defaults():
    # manifest_line uses .get() for optional keys and only requires id, kind, title, children
    bad = [{"id": "n1", "kind": "node", "title": "X", "children": []}]
    result = manifest_text(bad)
    assert "n1" in result
    assert "X" in result
