import pytest
from chatstore.tree_render import render_node, render_group
from chatstore.limits import NODE_MAX_CHARS


def _node(**overrides):
    base = {
        "id": "node-01",
        "title": "Setup the project",
        "episode": 1,
        "from": 1702100000000,
        "to": 1702103600000,
        "messages": 12,
        "covers": "initial setup and config",
        "answers": ["How was the project set up?"],
        "facts": [
            {"kind": "decision", "text": "Use pytest", "src": "msg-5", "quote": "let's use pytest"},
        ],
        "actions": 3,
    }
    base.update(overrides)
    return base


def _entry(n=1, tool="read_file", ok=True, private=False, args="foo.py"):
    return {"n": n, "tool": tool, "ok": ok, "private": private, "args": args, "facts": [], "out": "", "digest": ""}


def test_render_node_normal():
    node = _node()
    entries = [_entry(1), _entry(2, tool="write_file", args="main.py")]
    result = render_node(node, entries, "episode-01.transcript.md", "ledger-01.md")
    assert "# node-01: Setup the project" in result
    assert "Compaction 1 of this chat" in result
    assert "12 messages" in result
    assert "Covers: initial setup and config" in result
    assert "Questions this note can answer: How was the project set up?" in result
    assert "Use pytest" in result
    assert "episode-01.transcript.md" in result
    assert "read_file" in result


def test_render_node_no_facts_no_actions():
    node = _node(facts=[], actions=0, answers=[])
    result = render_node(node, [], "episode-02.transcript.md", "ledger-02.md")
    assert "(none were kept for this part)" in result
    assert "No tools were used in this part." in result
    assert "Questions this note can answer" not in result


def test_render_node_truncation():
    long_text = "x" * 5000
    node = _node(title=long_text, covers=long_text, answers=[long_text])
    result = render_node(node, [], "episode-01.transcript.md", "ledger-01.md")
    assert "[cut: this page is full]" in result
    assert len(result) <= NODE_MAX_CHARS


def test_render_group_normal():
    group = {
        "id": "group-01",
        "title": "Early work",
        "from": 1702100000000,
        "to": 1702110000000,
    }
    children = [
        {
            "title": "Part one",
            "episode": 1,
            "from": 1702100000000,
            "to": 1702103600000,
            "covers": "first topic",
            "facts": [
                {"kind": "decision", "text": "Use Python", "src": "msg-1", "quote": "python is fine"},
            ],
        },
        {
            "title": "Part two",
            "episode": 2,
            "from": 0,
            "to": 0,
            "covers": "second topic",
            "facts": [],
        },
    ]
    result = render_group(group, children)
    assert "# group-01: Early work" in result
    assert "2 compactions together" in result
    assert "## Part 1: Part one" in result
    assert "## Part 2: Part two" in result
    assert "Covers: first topic" in result
    assert "Use Python" in result
    assert "episode-01.transcript.md" in result
    assert "episode-02.transcript.md" in result


def test_render_group_empty_children():
    group = {"id": "group-02", "title": "Empty group", "from": 0, "to": 0}
    result = render_group(group, [])
    assert "# group-02: Empty group" in result
    assert "0 compactions together" in result


def test_render_group_truncation():
    group = {"id": "group-03", "title": "Big group", "from": 0, "to": 0}
    child = {
        "title": "x" * 2000,
        "episode": 1,
        "from": 0,
        "to": 0,
        "covers": "y" * 2000,
        "facts": [
            {"kind": "fact", "text": "z" * 2000, "src": "msg-1", "quote": "q" * 2000},
        ] * 5,
    }
    children = [child] * 3
    result = render_group(group, children)
    assert "[cut: this page is full]" in result
    assert len(result) <= NODE_MAX_CHARS
