import pytest
from chatstore.toolcalls import call_names, dump_tool_calls


def test_call_names_normal():
    raw1 = '[{"id": "call_1", "type": "function", "function": {"name": "get_weather", "arguments": "{}"}}]'
    raw2 = '[{"id": "call_2", "type": "function", "function": {"name": "search", "arguments": "{\\"q\\":\\"hi\\"}"}}]'
    result = call_names([raw1, raw2])
    assert result == {"call_1": "get_weather", "call_2": "search"}


def test_call_names_skips_empty_id():
    raw = '[{"id": "", "type": "function", "function": {"name": "foo", "arguments": "{}"}}]'
    result = call_names([raw])
    assert result == {}


def test_call_names_bad_input():
    result = call_names([None, "not json", '{"not": "a list"}'])
    assert result == {}


def test_dump_tool_calls_normal():
    calls = [
        {"id": "call_1", "type": "function", "function": {"name": "get_weather", "arguments": '{"city":"NYC"}'}},
    ]
    result = dump_tool_calls(calls)
    assert result == '[{"id": "call_1", "type": "function", "function": {"name": "get_weather", "arguments": "{\\"city\\":\\"NYC\\"}"}}]'


def test_dump_tool_calls_empty_list():
    result = dump_tool_calls([])
    assert result == "[]"
