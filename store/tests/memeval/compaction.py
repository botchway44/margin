"""What a compaction leaves, built the way the UI builds it (`ui/apps/chat/src/lib/utils/compaction.ts`, the constants in
`compaction.constants.ts`; a test compares the strings with the TypeScript so they cannot drift)."""

from __future__ import annotations

import json
import math
from dataclasses import dataclass
from pathlib import Path

from .arms import Arm
from .world import World

CHARS_PER_TOKEN = 3.5
KEPT_STEPS, KEPT_TOKENS = 5, 3000
SUMMARY_PLACEHOLDER = "{{SUMMARY}}"
CONTEXT_TEMPLATE = f"This conversation was compacted. Summary of the earlier exchange:\n\n{SUMMARY_PLACEHOLDER}"
NOTES_SEPARATOR = "\n\n---\n\nLater in the conversation:\n\n"
MAX_NOTES_TOKENS = 5000
EPISODES_HINT = ("\n\nThe original text of the earlier messages is saved word for word in files in {dir}/ (episode-01.transcript.md, "
                 "episode-02.transcript.md, ...; the matching .summary.md files hold the summaries). If you need an exact detail the summary "
                 "does not have, search those files with your file tools (grep_search, read_file) before you say you do not know.")
SYSTEM = "You are a helpful assistant in a chat app. Answer briefly. You have tools to look things up."


def tokens_of(text: str) -> int:
    return math.ceil(len(text) / CHARS_PER_TOKEN)


def wire(message: dict) -> dict:
    """A stored message as the chat request carries it."""
    role = message["role"]
    if role == "tool":
        return {"role": "tool", "tool_call_id": message.get("toolCallId", ""), "content": message["content"]}
    out: dict = {"role": role, "content": message["content"]}
    if role == "assistant" and message.get("toolCalls"):
        out["tool_calls"] = json.loads(message["toolCalls"])
    return out


def step_starts(messages: list[dict]) -> list[int]:
    return [i for i, m in enumerate(messages) if m["role"] != "tool"]


def kept_steps(region: list[dict]) -> list[dict]:
    """The last steps a compaction keeps as written: at most KEPT_STEPS, and at most KEPT_TOKENS tokens."""
    starts = step_starts(region)
    kept, used = 0, 0
    for i in range(len(starts) - 1, -1, -1):
        if kept >= KEPT_STEPS:
            break
        end = starts[i + 1] if i + 1 < len(starts) else len(region)
        size = sum(tokens_of(m["content"] + m.get("toolCalls", "")) for m in region[starts[i]:end])
        if used + size > KEPT_TOKENS:
            break
        used, kept = used + size, kept + 1
    return region[starts[len(starts) - kept]:] if kept else []


def notes_after(summaries: list[str], n: int) -> str:
    """The notes after n compactions: each summary appended word for word (the UI appends while the notes fit in 5000 tokens)."""
    return NOTES_SEPARATOR.join(s.strip() for s in summaries[:n])


def frame(notes: str, episodes_dir: Path) -> str:
    return CONTEXT_TEMPLATE.replace(SUMMARY_PLACEHOLDER, notes) + EPISODES_HINT.replace("{dir}", str(episodes_dir))


@dataclass(frozen=True)
class Context:
    messages: list[dict]  # system, the framed summary node (a user message, as in the UI), the kept steps: ready to send
    frame_tokens: int
    notes_over_limit: bool  # the UI would re-summarize all the notes (lossy) instead of appending


def system_message(arm: Arm, world: World) -> str:
    if not arm.pins:
        return SYSTEM
    return SYSTEM + "\n\nPinned facts (the user wants these kept word for word):\n" + "\n".join(f"{i}. {item.pin}" for i, item in enumerate(world.items, 1))


def build_context(world: World, n: int, summaries: list[str], arm: Arm, episodes_dir: Path, ledger: str = "") -> Context:
    """The request base after n compactions: compaction k folded segment k-1 (the chat is segments 0..n-1 when it happens)."""
    region = world.messages[: world.segments[n - 1][1]]
    notes = notes_after(summaries, n)
    text = frame(notes, episodes_dir) + (f"\n\n{ledger}" if ledger else "")
    messages = [{"role": "system", "content": system_message(arm, world)}, {"role": "user", "content": text}, *(wire(m) for m in kept_steps(region))]
    return Context(messages, tokens_of(text), tokens_of(notes) > MAX_NOTES_TOKENS)


def raw_context(world: World, n: int, limit_tokens: int = 9000) -> list[dict]:
    """The chat as it was just before compaction n (the cache holds this), cut on the left to fit the window."""
    region = world.messages[: world.segments[n - 1][1]]
    starts = step_starts(region)
    total = 0
    for i in range(len(starts) - 1, -1, -1):
        end = starts[i + 1] if i + 1 < len(starts) else len(region)
        total += sum(tokens_of(m["content"] + m.get("toolCalls", "")) for m in region[starts[i]:end])
        if total > limit_tokens:
            starts = starts[i + 1:]
            break
    return [wire(m) for m in region[starts[0]:]] if starts else []
