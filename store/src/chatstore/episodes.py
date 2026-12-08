"""Periodic memory: the original text of each batch of messages that a compaction summarized.

A compaction replaces a stretch of the chat with a summary, and a small model can leave a fact out
of it. So each compaction also saves what it summarized as plain files:

    <episodes dir>/<conversation id>/episode-01.transcript.md   the messages, word for word
    <episodes dir>/<conversation id>/episode-01.summary.md      what the summary said about them

The summary stays in the chat (semantic memory). The files are only opened when the model needs an
exact detail: it can search them with its file tools. Plain text, easy to read, grep and keep in git.
"""

from __future__ import annotations

import re
from collections.abc import Callable
from pathlib import Path

from .privacy import ToolTraffic, is_private, redact_private_tool_output

SAFE_ID = re.compile(r"^[A-Za-z0-9_-]{1,80}$")
MAX_MESSAGE_CHARS = 20_000  # one huge tool result must not make a huge file
ROLES = {"user", "assistant", "tool", "system"}


def _text(content: object) -> str:
    if isinstance(content, str):
        return content
    if isinstance(content, list):
        return "\n".join(
            str(part.get("text", "")) if part.get("type") == "text" else "[attachment]"
            for part in content
            if isinstance(part, dict)
        )
    return ""


def save_episode(
    base: Path, conv_id: str, index: int, messages: list[dict], summary: str, title: str = "",
    keep_private: bool = True, private_tool: Callable[[str], bool] = is_private,
) -> dict[str, str]:
    """Write one episode. Returns the folder and the two file paths. The output of a private tool is replaced by the same
    mark the notebook uses (privacy.py), unless `keep_private` is False (the person turned that rule off)."""
    if not SAFE_ID.match(conv_id):
        raise ValueError("bad conversation id")
    if not isinstance(index, int) or not 1 <= index <= 9999:
        raise ValueError("bad episode number")
    folder = base / conv_id
    folder.mkdir(parents=True, exist_ok=True)
    name = f"episode-{index:02d}"
    lines = [f"# {title or conv_id}: episode {index}", "", f"Conversation {conv_id}. The messages below were summarized by compaction {index}, word for word.", ""]
    names: dict[str, str] = {}
    for message in messages:
        said = message.get("role")
        role = said if isinstance(said, str) and said in ROLES else "unknown"
        text = _text(message.get("content")).strip()
        if keep_private:
            calls, call_id = message.get("toolCalls"), message.get("toolCallId")
            text = redact_private_tool_output(ToolTraffic(role, text, calls if isinstance(calls, str) else "", call_id if isinstance(call_id, str) else ""), names, private_tool).text
        if not text:
            continue
        if len(text) > MAX_MESSAGE_CHARS:
            text = text[:MAX_MESSAGE_CHARS] + f"\n[cut: {len(text) - MAX_MESSAGE_CHARS} more characters]"
        lines += [f"## {role}", "", text, ""]
    transcript = folder / f"{name}.transcript.md"
    summary_file = folder / f"{name}.summary.md"
    transcript.write_text("\n".join(lines), encoding="utf-8")
    summary_file.write_text(f"# Summary of episode {index}\n\n{summary.strip()}\n", encoding="utf-8")
    return {"dir": str(folder), "transcript": str(transcript), "summary": str(summary_file)}
