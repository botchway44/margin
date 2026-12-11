"""POST /api/summarize {messages, prompt} -> {summary, model, prompt_tokens, wall_ms}: the small model (or the summary writer the person chose) writes a compaction summary.

The route returns (status, body). server.py checks the content type, then hands over a `read_body` callable, so the body is read INSIDE the same try as before (a
Content-Length that is not a number is the same 400 as on main). Every try is one line in summaries.log (who, how long, how it ended, never the chat).
"""

from __future__ import annotations

import json
import time
from collections.abc import Callable

from . import sourcelog
from .ondemand import OnDemandServer
from .providers import PROVIDERS, ProviderError, Providers
from .summarize import SummaryTruncated, SummaryUnavailable, note_fallback, summarize

Answer = tuple[int, dict[str, object]]


def handle(read_body: Callable[[], bytes], providers: Providers | None, summary_server: OnDemandServer | None, summary_url: str | None) -> Answer:
    try:
        body = json.loads(read_body())
        messages, prompt = body["messages"], body["prompt"]
        if not isinstance(messages, list) or not isinstance(prompt, str) or not prompt.strip():
            raise ValueError("need messages (a list) and prompt (text)")
    except (ValueError, KeyError, json.JSONDecodeError) as error:
        return 400, {"error": f"bad request: {error}"}
    chosen = providers.current() if providers is not None else {"provider": "local-small", "model": ""}
    asked = time.monotonic()

    def logged(outcome: str, turns: int = len(messages), **more: object) -> None:  # a line in summaries.log: who, how long, how it ended (never the chat)
        sourcelog.write("summaries", "summary." + outcome, provider=chosen["provider"], turns=turns, seconds=time.monotonic() - asked, **more)

    if chosen["provider"] == "chat-model":
        logged("refused", reason="the chat model is chosen to write summaries")
        return 503, {"error": "the chat model is chosen to write summaries", "fallback": True}
    if providers is not None and chosen["provider"] in PROVIDERS and PROVIDERS[chosen["provider"]].binary:
        try:
            started = time.monotonic()
            text, who = providers.summarize(chosen["provider"], chosen["model"], messages, prompt)
        except ProviderError as error:
            logged("failed", reason=str(error)[:120])
            return 502, {"error": str(error), "fallback": False}
        logged("done", chars=len(text))
        return 200, {"summary": text, "model": who, "prompt_tokens": 0, "wall_ms": int((time.monotonic() - started) * 1000)}
    try:
        if summary_server is not None:  # load the small model now, unload it when idle
            with summary_server.use() as url:
                result = summarize(url, messages, prompt)
        else:
            result = summarize(summary_url, messages, prompt)
    except SummaryUnavailable as error:
        # "fallback" is true only when no summary model is set up at all. If one is set up and failed, the chat must not quietly switch to the big model: it would
        # block the user's chat for minutes.
        no_model = summary_server is None and summary_url is None
        logged("failed", reason=str(error)[:120])
        return 503, {"error": str(error), "fallback": no_model}
    except SummaryTruncated as error:
        note_fallback()
        logged("failed", reason=str(error)[:120])
        return 502, {"error": str(error)}
    logged("done", chars=len(result.text), prompt_tokens=result.prompt_tokens)
    return 200, {"summary": result.text, "model": result.model, "prompt_tokens": result.prompt_tokens, "wall_ms": result.wall_ms, "path": result.path}
