"""What the model's long-term copies of a chat (the notebook, the saved episodes, the exported traces) must not keep.

THE RULE, for every tool and not for any one vendor: what a tool brings back, and what the model sent it, is private
unless the tool's own connector says it is not. A connector that comes from a linked account or an outside server is
private by default (`Connector.private_data`, `ToolSource.private_data`); only the ones that declare `private_data =
False` (the public web, Margin's own sandbox, its own notes) and Margin's own chat tools (chat_tools.py) are kept.
Forgetting to declare therefore fails safe: the text is replaced by PRIVATE_MARK.

This module knows no vendor by name. Connectors are in connectors/, the tool list of the chat window in chat_tools.py.
"""

from __future__ import annotations

from collections.abc import Callable, Collection
from dataclasses import dataclass, replace

from .toolcalls import ToolCall, call_names, dump_tool_calls, parse_tool_calls

PRIVATE_MARK = "(private: from a connected account or an outside tool)"


class ToolPrivacy:
    """Answers `is_private(tool name)` from the tools that were declared public. Anything else is private."""

    def __init__(self, public_tools: Callable[[], Collection[str]]) -> None:
        self._public_tools = public_tools

    def is_private(self, tool_name: str) -> bool:
        return tool_name not in self._public_tools()

    @classmethod
    def from_registry(cls, registry: object) -> ToolPrivacy:
        from .chat_tools import PUBLIC_CHAT_TOOLS
        from .connectors.base import Registry

        if not isinstance(registry, Registry):
            raise TypeError("a connector registry is needed")
        return cls(lambda: registry.public_tool_names() | PUBLIC_CHAT_TOOLS)


_current: ToolPrivacy | None = None


def configure(privacy: ToolPrivacy) -> None:
    """The store calls this once, with the privacy of the registry it runs (so a connector added to the registry is covered)."""
    global _current
    _current = privacy


def is_private(tool_name: str) -> bool:
    global _current
    if _current is None:
        from .connectors import default_registry

        _current = ToolPrivacy.from_registry(default_registry())
    return _current.is_private(tool_name)


@dataclass(frozen=True)
class ToolTraffic:
    """The parts of one message that carry what a tool was asked and what it answered."""

    role: str
    text: str
    tool_calls: str  # the message's `toolCalls` JSON text ('' for none)
    tool_call_id: str  # for a tool result: the call it answers ('' for none)


def redact_private_tool_output(item: ToolTraffic, names: dict[str, str], private: Callable[[str], bool] = is_private) -> ToolTraffic:
    """A copy of the message with the output of a private tool and the arguments of a private call replaced by PRIVATE_MARK.
    `names` maps a tool call id to the tool's name; the calls of this message are added to it, so a result that arrives later is found."""
    calls = parse_tool_calls(item.tool_calls)
    names.update(call_names([item.tool_calls]))
    text = PRIVATE_MARK if item.role == "tool" and private(names.get(item.tool_call_id, "")) else item.text
    if not any(private(call["function"]["name"]) for call in calls):
        return replace(item, text=text)
    hidden: list[ToolCall] = [{**call, "function": {"name": call["function"]["name"], "arguments": PRIVATE_MARK}} if private(call["function"]["name"]) else call
                              for call in calls]
    return replace(item, text=text, tool_calls=dump_tool_calls(hidden))

