import pytest
from chatstore.ledger_digest import digest_of, facts_of


def test_digest_of_known_tool_read_file(tmp_path):
    args = {"path": "src/main.py"}
    text = "line one\nline two\nline three"
    result = digest_of("read_file", args, text)
    assert "src/main.py" in result
    assert "3 lines" in result


def test_digest_of_unknown_tool_truncates(tmp_path):
    args = {"query": "hello"}
    text = "a" * 200
    result = digest_of("unknown_tool", args, text)
    assert len(result) <= 120


def test_digest_of_write_file_bytes(tmp_path):
    args = {"path": "out.txt", "content": "hello"}
    text = ""
    result = digest_of("write_file", args, text)
    assert "out.txt" in result
    assert "5 bytes" in result


def test_facts_of_finds_error_code(tmp_path):
    text = "Got HTTP 404 not found at https://example.com/page"
    result = facts_of(text)
    assert "404" in result or any("404" in f for f in result)
    assert any("https://example.com/page" in f for f in result)


def test_facts_of_empty_text(tmp_path):
    result = facts_of("")
    assert result == []


def test_facts_of_caps_at_five(tmp_path):
    text = "ERR-100 ERR-200 ERR-300 ERR-400 ERR-500 ERR-600 ERR-700"
    result = facts_of(text)
    assert len(result) <= 5
