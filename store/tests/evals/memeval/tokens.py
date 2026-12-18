"""How many tokens the chat model counts, offline. `compaction.tokens_of` is the app's rough rule (3.5 characters per token, used to
decide what a compaction keeps). The model's own count depends on WHAT the text is: the first long-chat pilot sized the window with 3.5
and the server counted 82% of the window at N=1 but 64% at N=3, because the later stretches hold more filler prose (6.6 characters per
token) and less tool output (2.1 characters per token). So the long chat is sized with these per-kind constants, measured with
`llama-tokenize` on Qwen3.5-9B (2026-12-09) and checked by a fixture test; the real runs report the server's count as "window used"."""

from __future__ import annotations

import json

CHARS_PER_TOKEN = {"system": 4.4, "frame": 4.5, "user": 3.7, "assistant": 6.6, "tool": 2.2, "calls": 3.55}
MESSAGE_OVERHEAD = 4  # the chat template's role marks around each message
TOOLS_OVERHEAD = 558  # the seven tool definitions the harness sends with every request


def text_tokens(kind: str, text: str) -> float:
    return len(text) / CHARS_PER_TOKEN[kind]


def message_tokens(message: dict, frame: bool = False) -> float:
    """One message in the wire form of `compaction.wire` (a `tool_calls` list counts as the JSON it is sent as)."""
    role = message["role"]
    kind = "frame" if frame else role if role in CHARS_PER_TOKEN else "user"
    total = text_tokens(kind, message.get("content") or "") + MESSAGE_OVERHEAD
    if message.get("tool_calls"):
        total += text_tokens("calls", json.dumps(message["tool_calls"]))
    return total


def request_tokens(messages: list[dict], framed: bool) -> int:
    """A whole request: the tool definitions plus every message; with `framed` the second message is the compaction frame."""
    return round(TOOLS_OVERHEAD + sum(message_tokens(m, frame=framed and i == 1) for i, m in enumerate(messages)))
