import json
import pytest
from chatstore.toolcalls import parse_tool_calls, tool_names


def test_parse_tool_calls_normal(tmp_path):
    raw = json.dumps([
        {"id": "call_1", "type": "function", "function": {"name": "get_weather", "arguments": '{"city": "NY"}'}},
        {"id": "call_2", "type": "function", "function": {"name": "send_msg", "arguments": '{"to": "bob"}'}},
    ])
    result = parse_tool_calls(raw)
    assert len(result) == 2
    assert result[0]["id"] == "call_1"
    assert result[0]["function"]["name"] == "get_weather"
    assert result[0]["function"]["arguments"] == '{"city": "NY"}'
    assert result[1]["function"]["name"] == "send_msg"


def test_parse_tool_calls_skips_missing_name(tmp_path):
    raw = json.dumps([
        {"id": "call_1", "type": "function", "function": {"name": "valid_tool", "arguments": "{}"}},
        {"id": "call_2", "type": "function", "function": {"arguments": "{}"}},
        {"id": "call_3", "type": "function"},
    ])
    result = parse_tool_calls(raw)
    assert len(result) == 1
    assert result[0]["function"]["name"] == "valid_tool"


def test_parse_tool_calls_none_input(tmp_path):
    result = parse_tool_calls(None)
    assert result == []


def test_parse_tool_calls_invalid_json(tmp_path):
    result = parse_tool_calls("not json at all {{{")
    assert result == []


def test_parse_tool_calls_non_list_json(tmp_path):
    result = parse_tool_calls(json.dumps({"key": "value"}))
    assert result == []


def test_tool_names_returns_names(tmp_path):
    raw = json.dumps([
        {"id": "c1", "type": "function", "function": {"name": "alpha", "arguments": "{}"}},
        {"id": "c2", "type": "function", "function": {"name": "beta", "arguments": "{}"}},
    ])
    assert tool_names(raw) == ["alpha", "beta"]
    assert tool_names(None) == []
