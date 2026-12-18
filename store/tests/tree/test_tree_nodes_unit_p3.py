import pytest
from pathlib import Path
from chatstore.tree_nodes import counts, code_node
from chatstore.chatdirs import ChatDirs


def test_counts_normal():
    facts = [
        {"kind": "decision", "text": "use postgres", "quote": "use postgres", "src": "user"},
        {"kind": "rule", "text": "always test", "quote": "always test", "src": "user"},
        {"kind": "fact", "text": "python 3.12", "quote": "python 3.12", "src": "user"},
    ]
    entries = [
        {"tool": "bash", "t": 100, "args": "ls", "result": "ok"},
        {"tool": "read", "t": 200, "args": "foo.py", "result": "content"},
    ]
    parts = [("user", "hello"), ("tool", "result"), ("assistant", "hi")]
    decisions, actions = counts(facts, entries, parts)
    assert decisions == 2
    assert actions == 2


def test_counts_edge_empty():
    decisions, actions = counts([], [], [])
    assert decisions == 0
    assert actions == 0


def test_counts_fallback_to_parts():
    facts = [{"kind": "decision", "text": "x", "quote": "x", "src": "user"}]
    parts = [("user", "hi"), ("tool", "result1"), ("tool", "result2"), ("assistant", "bye")]
    decisions, actions = counts(facts, [], parts)
    assert decisions == 1
    assert actions == 2


def test_code_node_no_transcript(tmp_path):
    dirs = ChatDirs(tmp_path, "me", "index")
    result = code_node(dirs, "conv1", 0)
    assert result is None


def test_code_node_normal(tmp_path):
    dirs = ChatDirs(tmp_path, "me", "index")
    folder = dirs.episodes("conv1")
    folder.mkdir(parents=True, exist_ok=True)
    transcript = folder / "episode-00.transcript.md"
    transcript.write_text(
        "## User\nI want to build a REST API with FastAPI.\n\n## Assistant\nSure, let's start.\n",
        encoding="utf-8",
    )
    result = code_node(dirs, "conv1", 0)
    assert result is not None
    assert result["v"] == 1
    assert result["id"] == "n0"
    assert result["kind"] == "leaf"
    assert result["episode"] == 0
    assert result["writer"] == "code"
    assert result["tries"] == 0
    # sections() may not parse "## User" format, so title falls back to "Compaction {index}"
    assert result["title"] == "Compaction 0"
    assert isinstance(result["facts"], list)
    assert isinstance(result["decisions"], int)
    assert isinstance(result["actions"], int)
    assert result["transcript"] == "episode-00.transcript.md"
    assert result["summary"] == "episode-00.summary.md"


def test_code_node_bad_input(tmp_path):
    dirs = ChatDirs(tmp_path, "me", "index")
    folder = dirs.episodes("conv1")
    folder.mkdir(parents=True, exist_ok=True)
    transcript = folder / "episode-01.transcript.md"
    transcript.write_text("", encoding="utf-8")
    result = code_node(dirs, "conv1", 1, messages=[], summary="")
    assert result is not None
    assert result["episode"] == 1
    assert result["messages"] == 0
    assert result["from"] == 0
    assert result["to"] == 0
