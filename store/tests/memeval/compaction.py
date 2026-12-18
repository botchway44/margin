"""What a compaction leaves, built the way the UI builds it (`ui/lib/agent-core/src/compaction.ts`, the constants in
`ui/lib/agent-core/src/constants/compaction.ts`; a test compares the strings with the TypeScript so they cannot drift)."""

from __future__ import annotations

import json
import math
from dataclasses import dataclass
from pathlib import Path

from .arms import Arm
from .world import World

CHARS_PER_TOKEN = 3.5
AUTO_THRESHOLD = 0.7  # compact before a send once the chat would use this share of the window (COMPACTION.AUTO_THRESHOLD; a test compares)
KEPT_STEPS, KEPT_TOKENS = 5, 3000
SUMMARY_PLACEHOLDER = "{{SUMMARY}}"
CONTEXT_TEMPLATE = f"This conversation was compacted. Summary of the earlier exchange:\n\n{SUMMARY_PLACEHOLDER}"
NOTES_SEPARATOR = "\n\n---\n\nLater in the conversation:\n\n"
MAX_NOTES_TOKENS = 5000
LEDGER_CLAUSE = "; the transcripts also list every tool call, and ledger-01.md, ... list what each tool did"
_HINT = ("\n\nThe original text of the earlier messages is saved word for word in files in {dir}/ (episode-01.transcript.md, "
         "episode-02.transcript.md, ...; the matching .summary.md files hold the summaries{clause}). If you need an exact detail the summary "
         "does not have, search those files with your file tools (grep_search, read_file) before you say you do not know.")
EPISODES_HINT_BEFORE_LEDGER = _HINT.replace("{clause}", "")  # what arm A0 and A1 read: the hint before slice 1
EPISODES_HINT = _HINT.replace("{clause}", LEDGER_CLAUSE)  # arm A2: today's constant
LEDGER_INTRO = ("What the tools did in the earlier part of this conversation (built by code from the real tool calls, newest last). "
                "A line ending in output_read id=... has its whole result saved: call output_read with that id for the exact text.")
MEMORY_FRAME_MAX_TOKENS = 2500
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


def ledger_section(ledger: str, reserved: int = 0) -> str:
    """The newest ledger lines that fit the frame budget (less what the manifest takes), under their heading (the UI's `ledgerSection`)."""
    lines = [line for line in ledger.split("\n") if line.strip()]
    room = MEMORY_FRAME_MAX_TOKENS * CHARS_PER_TOKEN - len(LEDGER_INTRO) - reserved
    kept: list[str] = []
    used = 0
    for line in reversed(lines):
        if used + len(line) + 1 > room:
            break
        kept.insert(0, line)
        used += len(line) + 1
    return f"\n\n{LEDGER_INTRO}\n" + "\n".join(kept) if kept else ""


def frame(notes: str, episodes_dir: Path, ledger: str | None = None, manifest: str | None = None) -> str:
    """The framed node. `ledger` None is the frame before slice 1 (A0, A1); a string is the new one: summary, ledger lines, hint.
    `manifest` (A3) is the store's manifest text, which replaces the hint, with the folder put in where it says {dir} (the UI's `manifestSection`)."""
    if manifest:
        shown = "\n\n" + manifest.strip().replace("{dir}", str(episodes_dir))
        return CONTEXT_TEMPLATE.replace(SUMMARY_PLACEHOLDER, notes) + (ledger_section(ledger or "", len(shown)) if ledger else "") + shown
    hint = (EPISODES_HINT_BEFORE_LEDGER if ledger is None else EPISODES_HINT).replace("{dir}", str(episodes_dir))
    return CONTEXT_TEMPLATE.replace(SUMMARY_PLACEHOLDER, notes) + (ledger_section(ledger) if ledger else "") + hint


@dataclass(frozen=True)
class Context:
    messages: list[dict]  # system, the framed summary node (a user message, as in the UI), the kept steps: ready to send
    frame_tokens: int
    notes_over_limit: bool  # the UI would re-summarize all the notes (lossy) instead of appending


def should_compact(live_tokens: int, window: int) -> bool:
    """The real rule: the next send compacts first when the chat would use AUTO_THRESHOLD of the window."""
    return live_tokens >= AUTO_THRESHOLD * window


def system_message(arm: Arm, world: World, n: int) -> str:
    """Arm A1 pins what has been said by compaction n (a fact said later cannot be pinned yet)."""
    if not arm.pins:
        return SYSTEM
    return SYSTEM + "\n\nPinned facts (the user wants these kept word for word):\n" + "\n".join(f"{i}. {item.pin}" for i, item in enumerate(world.asked(n), 1))


def build_context(world: World, n: int, summaries: list[str], arm: Arm, episodes_dir: Path, ledger: str = "", manifest: str = "", live_end: int | None = None) -> Context:
    """The request base after n compactions: compaction k folded segment k-1 (the chat is segments 0..n-1 when it happens), then the
    live messages that came after it (a long chat: up to `live_end(n)`, the window filling; the first chat: none).
    `ledger` is the tail the store returns from `save_episode`; `manifest` what it returns from `record_episode`; only an arm with the switch on uses them."""
    region = world.messages[: world.segments[n - 1][1]]
    live = world.messages[world.segments[n - 1][1]: live_end if live_end is not None else world.live_end(n)]
    notes = notes_after(summaries, n)
    text = frame(notes, episodes_dir, ledger if arm.ledger else None, manifest if arm.tree else None)
    messages = [{"role": "system", "content": system_message(arm, world, n)}, {"role": "user", "content": text}, *(wire(m) for m in kept_steps(region)), *(wire(m) for m in live)]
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
