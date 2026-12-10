import pytest
from chatstore.importer import ImportResult, parse_jsonl


def test_import_result_fields():
    r = ImportResult(imported=3, skipped=1, messages=10)
    assert r.imported == 3
    assert r.skipped == 1
    assert r.messages == 10


def test_parse_jsonl_normal():
    lines = [
        '{"type": "session", "id": "c1", "harness": "h", "group": {"id": "g1"}}',
        '{"type": "message", "message": {"role": "user", "content": "hi"}}',
        '{"type": "message", "message": {"role": "assistant", "content": "hello"}}',
    ]
    result = parse_jsonl("\n".join(lines))
    assert len(result) == 1
    conv, msgs, group = result[0]
    assert conv["id"] == "c1"
    assert "harness" not in conv
    assert "type" not in conv
    assert group == {"id": "g1"}
    assert len(msgs) == 2
    assert msgs[0]["role"] == "user"
    assert msgs[1]["role"] == "assistant"


def test_parse_jsonl_tool_calls_serialized():
    lines = [
        '{"type": "session", "id": "c1"}',
        '{"type": "message", "message": {"role": "assistant", "toolCalls": [{"name": "foo"}]}}',
    ]
    result = parse_jsonl("\n".join(lines))
    conv, msgs, group = result[0]
    assert msgs[0]["toolCalls"] == '[{"name": "foo"}]'


def test_parse_jsonl_empty_text():
    result = parse_jsonl("")
    assert result == []


def test_parse_jsonl_message_before_session_raises():
    lines = ['{"type": "message", "message": {"role": "user", "content": "hi"}}']
    with pytest.raises(ValueError, match="message record before any session record"):
        parse_jsonl("\n".join(lines))


def test_parse_jsonl_skips_blank_lines_and_unknown_types():
    lines = [
        "",
        '{"type": "session", "id": "c1"}',
        "",
        '{"type": "unknown", "data": 123}',
        "",
    ]
    result = parse_jsonl("\n".join(lines))
    assert len(result) == 1
    assert result[0][0]["id"] == "c1"
    assert result[0][1] == []
