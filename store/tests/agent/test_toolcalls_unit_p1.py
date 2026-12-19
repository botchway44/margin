import json
import pytest
from chatstore.toolcalls import FunctionCall, ToolCall


def test_function_call_typed_dict():
    fc: FunctionCall = {"name": "get_weather", "arguments": '{"city": "Paris"}'}
    assert fc["name"] == "get_weather"
    assert fc["arguments"] == '{"city": "Paris"}'


def test_tool_call_typed_dict():
    tc: ToolCall = {
        "id": "call_123",
        "type": "function",
        "function": {"name": "search", "arguments": '{"q": "hello"}'},
    }
    assert tc["id"] == "call_123"
    assert tc["type"] == "function"
    assert tc["function"]["name"] == "search"
    assert tc["function"]["arguments"] == '{"q": "hello"}'


def test_tool_call_nested_function_call():
    fc: FunctionCall = {"name": "do_nothing", "arguments": "{}"}
    tc: ToolCall = {"id": "call_0", "type": "function", "function": fc}
    assert tc["function"] is fc
    assert tc["function"]["name"] == "do_nothing"


def test_function_call_empty_arguments():
    fc: FunctionCall = {"name": "ping", "arguments": ""}
    assert fc["name"] == "ping"
    assert fc["arguments"] == ""


def test_tool_call_missing_id_edge_case():
    tc: ToolCall = {"id": "", "type": "function", "function": {"name": "x", "arguments": "{}"}}
    assert tc["id"] == ""
    assert tc["function"]["name"] == "x"


def test_function_call_bad_input_not_a_dict():
    with pytest.raises(TypeError):
        bad: FunctionCall = "not a dict"  # type: ignore[assignment]
        _ = bad["name"]
