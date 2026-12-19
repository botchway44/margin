import json
import pytest
from chatstore.notebook_resume import build_resume, _clip
from chatstore.limits import RESUME_ANSWER_CHARS as ANSWER_CHARS, RESUME_MAX_CHARS as MAX_CHARS


def test_empty_entries():
    result = build_resume([], "", [])
    assert result == "The notebook is empty: nothing has been written down in this chat yet."


def test_clip_short_text():
    assert _clip("hello world", 100) == "hello world"


def test_clip_long_text():
    text = "a" * 200
    result = _clip(text, 50)
    assert len(result) == 50
    assert result[-1] == "…"


def test_clip_collapses_whitespace():
    assert _clip("  hello   world  ", 100) == "hello world"


def test_basic_resume_structure(tmp_path):
    entries = [
        {"role": "user", "text": "Do something", "page": 1},
        {"role": "assistant", "text": "Done!", "page": 1},
    ]
    result = build_resume(entries, "1 | 2024-01-01 | Do something | none", [])
    assert "Where we were" in result
    assert "1 pages in the notebook" in result
    assert "Do something" in result
    assert "Done!" in result


def test_last_three_requests(tmp_path):
    entries = []
    for i in range(5):
        entries.append({"role": "user", "text": f"Request {i}", "page": i + 1})
        entries.append({"role": "assistant", "text": f"Answer {i}", "page": i + 1})
    result = build_resume(entries, "", [])
    # Should show last 3 user requests (2, 3, 4)
    assert "Request 2" in result
    assert "Request 3" in result
    assert "Request 4" in result
    assert "Request 0" not in result
    assert "Request 1" not in result


def test_synthetic_user_excluded(tmp_path):
    entries = [
        {"role": "user", "text": "Real request", "page": 1},
        {"role": "user", "text": "Synthetic", "page": 1, "synthetic": True},
        {"role": "assistant", "text": "Response", "page": 1},
    ]
    result = build_resume(entries, "", [])
    assert "Real request" in result
    assert "Synthetic" not in result


def test_no_assistant_answer(tmp_path):
    entries = [
        {"role": "user", "text": "Hello", "page": 1},
    ]
    result = build_resume(entries, "", [])
    assert "Your last answer: none yet" in result


def test_open_tasks_included(tmp_path):
    entries = [
        {"role": "user", "text": "Task please", "page": 1},
        {"role": "assistant", "text": "OK", "page": 1},
    ]
    tasks = [
        {"status": "todo", "title": "Fix bug", "note": "urgent"},
        {"status": "done", "title": "Already done"},
    ]
    result = build_resume(entries, "", tasks)
    assert "Fix bug" in result
    assert "urgent" in result
    assert "Already done" not in result


def test_open_tasks_statuses(tmp_path):
    entries = [
        {"role": "user", "text": "Work", "page": 1},
        {"role": "assistant", "text": "Sure", "page": 1},
    ]
    tasks = [
        {"status": "todo", "title": "Task A"},
        {"status": "doing", "title": "Task B"},
        {"status": "input", "title": "Task C"},
        {"status": "done", "title": "Task D"},
        {"status": "cancelled", "title": "Task E"},
    ]
    result = build_resume(entries, "", tasks)
    assert "Task A" in result
    assert "Task B" in result
    assert "Task C" in result
    assert "Task D" not in result
    assert "Task E" not in result


def test_index_tail_lines(tmp_path):
    entries = [
        {"role": "user", "text": "Hi", "page": 1},
        {"role": "assistant", "text": "Hello", "page": 1},
    ]
    index = "1 | 2024-01-01 | Hi | none\n2 | 2024-01-02 | Next | tool1\n"
    result = build_resume(entries, index, [])
    assert "1 | 2024-01-01 | Hi | none" in result
    assert "2 | 2024-01-02 | Next | tool1" in result


def test_index_tail_max_8_lines(tmp_path):
    entries = [
        {"role": "user", "text": "Hi", "page": 1},
        {"role": "assistant", "text": "Hello", "page": 1},
    ]
    lines = [f"{i} | 2024-01-{i:02d} | Request {i} | none" for i in range(1, 15)]
    index = "\n".join(lines)
    result = build_resume(entries, index, [])
    # Only last 8 lines should appear
    assert "Request 14" in result
    assert "Request 7" in result
    assert "Request 6" not in result


def test_max_chars_truncation():
    # Build a resume that exceeds MAX_CHARS by using many entries with long text
    entries = []
    for i in range(20):
        entries.append({"role": "user", "text": f"Request number {i} " + "x" * 290, "page": i + 1})
        entries.append({"role": "assistant", "text": "y" * ANSWER_CHARS, "page": i + 1})
    # Add a long index to push the total over MAX_CHARS
    index_lines = [f"{i} | 2024-01-01 | Some request | tool" for i in range(1, 100)]
    index = "\n".join(index_lines)
    tasks = [{"status": "todo", "title": f"Task {i} " + "z" * 90, "note": "n" * 90} for i in range(8)]
    result = build_resume(entries, index, tasks)
    assert len(result) <= MAX_CHARS
    # The result may or may not be truncated depending on actual sizes;
    # if it is truncated the last char is '…', otherwise it fits within MAX_CHARS
    if len(result) == MAX_CHARS:
        assert result[-1] == "…"


def test_tools_counted_since_last3(tmp_path):
    entries = [
        {"role": "user", "text": "Old request", "page": 1, "toolCalls": json.dumps([{"function": {"name": "old_tool"}}])},
        {"role": "assistant", "text": "Old answer", "page": 1},
        {"role": "user", "text": "Req 2", "page": 2, "toolCalls": json.dumps([{"function": {"name": "search"}}])},
        {"role": "assistant", "text": "Ans 2", "page": 2},
        {"role": "user", "text": "Req 3", "page": 3, "toolCalls": json.dumps([{"function": {"name": "search"}}])},
        {"role": "assistant", "text": "Ans 3", "page": 3},
        {"role": "user", "text": "Req 4", "page": 4, "toolCalls": json.dumps([{"function": {"name": "browse"}}])},
        {"role": "assistant", "text": "Ans 4", "page": 4},
    ]
    result = build_resume(entries, "", [])
    # Tools since last3[0] which is Req 2 (index 2)
    assert "search x2" in result
    assert "browse x1" in result
    assert "old_tool" not in result


def test_no_tools_used(tmp_path):
    entries = [
        {"role": "user", "text": "Just chat", "page": 1},
        {"role": "assistant", "text": "Sure!", "page": 1},
    ]
    result = build_resume(entries, "", [])
    assert "Tools used since: none" in result


def test_private_text_shows_placeholder(tmp_path):
    entries = [
        {"role": "user", "text": "", "page": 1},
        {"role": "assistant", "text": "Response", "page": 1},
    ]
    result = build_resume(entries, "", [])
    assert "(kept private)" in result
