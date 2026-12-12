"""Write a conversation summary with a small, fast model instead of the main one.

Why: the main model thinks before it writes. Asked for a 1,500-token summary it spent all of them
thinking and wrote nothing (measured 2026-12-05), and it takes the main model away from the chat.
A small model with no thinking step gave a usable 283-word summary of a 28k-token chat in 19 s.

Measured 2026-12-07: the small model (gemma-4 E4B) ALSO thinks first. llama-server returns that in `reasoning_content`
and it counts against max_tokens, so a small limit leaves `content` empty with finish_reason "length". Turning the
thinking off (`enable_thinking: false`) made it answer "no conversation provided" on a 24k-token chat, so it stays on
and the fixed limit (4096) leaves room for it.

The UI sends the messages it would have sent to the main model plus the instruction. This calls
the small model's own server (llama-server, OpenAI-compatible) as a stream the store can stop (summary_call.py) and returns the text.
"""

from __future__ import annotations

import logging
import time
from collections.abc import Callable
from dataclasses import dataclass, replace

from .summary_call import CallFailed, CallStopped, post_chat


log = logging.getLogger("chatstore.summarize")

BRIEF_SUFFIX = (
    "\n\nIMPORTANT: your last answer was cut off because it was too long. Be brief this time: at most 250 words, "
    "plain sentences, no headings or lists. Keep every name and number, and every decision, exactly as written; "
    "leave out detail that is not one of those. Finish the summary."
)


class SummaryUnavailable(Exception):
    """No summary server is configured or it cannot be reached."""


class SummaryCancelled(SummaryUnavailable):
    """The call was stopped on purpose (the app hung up, or a person's own call needed the small model): nothing was kept."""


class SummaryTruncated(Exception):
    """The summary hit the token limit, so it would end mid-sentence."""


@dataclass(frozen=True)
class Summary:
    text: str
    model: str
    prompt_tokens: int
    wall_ms: int
    path: str = "small-ok"  # which path ran: "small-ok" or "small-retry" (a failure is "fallback", counted by note_fallback)


# How many summaries took each path since the store started, so "does the small model cope" is a number, not a feeling.
PATH_COUNTS: dict[str, int] = {"small-ok": 0, "small-retry": 0, "fallback": 0}


def note_fallback() -> None:
    PATH_COUNTS["fallback"] += 1
    log.warning("summary path=fallback counts=%s", PATH_COUNTS)


def flatten(content: object) -> str:
    """Message content can be a list of parts (text and images). A text-only model gets the text,
    with a marker where an image was, so it knows something was there."""
    if isinstance(content, str):
        return content
    if isinstance(content, list):
        parts = []
        for part in content:
            if isinstance(part, dict) and part.get("type") == "text":
                parts.append(str(part.get("text", "")))
            elif isinstance(part, dict):
                parts.append("[an image was attached here]")
        return "\n".join(parts)
    return ""


def summarize(
    summary_url: str | None, messages: list[dict], prompt: str, max_tokens: int = 4096, timeout: float = 600,
    stop: Callable[[], bool] | None = None,
) -> Summary:
    """Write the summary. The limit is a fixed max_tokens. A reply cut by the limit
    (or empty) is retried once with a stricter "be brief" instruction; a second cut raises SummaryTruncated."""
    try:
        result = _ask(summary_url, messages, prompt, max_tokens, timeout, stop)
        PATH_COUNTS["small-ok"] += 1
        log.info("summary path=small-ok counts=%s", PATH_COUNTS)
        return result
    except SummaryTruncated as first:
        log.warning("summary model ran out of tokens (%s); making one retry with a stricter be-brief instruction", first)
        try:
            result = replace(_ask(summary_url, messages, prompt + BRIEF_SUFFIX, max_tokens, timeout, stop), path="small-retry")
            PATH_COUNTS["small-retry"] += 1
            log.info("summary path=small-retry counts=%s", PATH_COUNTS)
            return result
        except SummaryTruncated:
            log.warning("summary model ran out of tokens again after the retry; falling back (the chat model, or an error if none is allowed)")
            raise


def _ask(summary_url: str | None, messages: list[dict], prompt: str, max_tokens: int, timeout: float, stop: Callable[[], bool] | None) -> Summary:
    if not summary_url:
        raise SummaryUnavailable("no summary server is configured (start the store with --summary-url)")
    wire = [
        {"role": m["role"], "content": flatten(m.get("content"))}
        for m in messages
        if m.get("role") in ("system", "user", "assistant") and flatten(m.get("content")).strip()
    ]
    wire.append({"role": "user", "content": prompt})
    started = time.monotonic()
    try:
        reply = post_chat(summary_url, {"messages": wire, "max_tokens": max_tokens}, timeout, stop)
    except CallStopped as error:
        raise SummaryCancelled("the summary was stopped") from error
    except CallFailed as error:
        raise SummaryUnavailable(f"summary server not reachable at {summary_url}: {error}") from error
    text = reply.content.strip()
    if reply.finish == "length" or not text:
        raise SummaryTruncated("the summary model ran out of tokens before finishing")
    return Summary(
        text=text,
        model=reply.model.rsplit("/", 1)[-1],
        prompt_tokens=reply.prompt_tokens,
        wall_ms=int((time.monotonic() - started) * 1000),
    )
