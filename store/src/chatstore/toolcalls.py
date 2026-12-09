"""A tool call as the chat stores it (the OpenAI shape, kept as JSON text in a message's `toolCalls`), read in one place.

Everything that needs the names of the tools a message called, or the call that goes with a tool result, uses these
functions instead of opening the JSON by hand.
"""

from __future__ import annotations

import json
from collections.abc import Iterable
from typing import TypedDict


class FunctionCall(TypedDict):
    name: str
    arguments: str


class ToolCall(TypedDict):
    id: str
    type: str
    function: FunctionCall


def parse_tool_calls(raw: str | None) -> list[ToolCall]:
    """The calls in a message's `toolCalls` text. Text that is not a list of calls gives none; a call without a
    function name is skipped; a missing id is the empty text."""
    try:
        listed = json.loads(raw or "[]")
    except ValueError:
        return []
    out: list[ToolCall] = []
    if not isinstance(listed, list):
        return out
    for item in listed:
        function = item.get("function") if isinstance(item, dict) else None
        if not isinstance(item, dict) or not isinstance(function, dict) or not isinstance(function.get("name"), str):
            continue
        arguments = function.get("arguments")
        call_id = item.get("id")
        kind = item.get("type")
        out.append({"id": call_id if isinstance(call_id, str) else "", "type": kind if isinstance(kind, str) else "function",
                    "function": {"name": function["name"], "arguments": arguments if isinstance(arguments, str) else json.dumps(arguments or {})}})
    return out


def tool_names(raw: str | None) -> list[str]:
    return [call["function"]["name"] for call in parse_tool_calls(raw)]


def call_names(raws: Iterable[str | None]) -> dict[str, str]:
    """Tool call id -> tool name, from the `toolCalls` texts of the assistant messages."""
    return {call["id"]: call["function"]["name"] for raw in raws for call in parse_tool_calls(raw) if call["id"]}


def dump_tool_calls(calls: list[ToolCall]) -> str:
    return json.dumps(calls)
