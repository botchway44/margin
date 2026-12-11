"""POST /api/summarize {messages, prompt} -> {summary, model, prompt_tokens, wall_ms}: the small model (or the summary writer the person chose) writes a compaction summary.

The route returns (status, body). server.py checks the content type, then hands over a `read_body` callable, so the body is read INSIDE the same try as before (a
Content-Length that is not a number is the same 400 as on main). Every try is one line in summaries.log (who, how long, how it ended, never the chat).
"""

from __future__ import annotations

import contextlib
import json
import socket
import time
from collections.abc import Callable
from email.message import Message
from io import BufferedIOBase
from typing import Protocol

from . import sourcelog
from .client_gone import has_hung_up
from .ondemand import OnDemandServer
from .pagetoken import MESSAGE as TOKEN_MESSAGE
from .providers import PROVIDERS, ProviderError, Providers
from .small_lane import LaneBusy, NobodyWaiting, SmallLane
from .summarize import (
    SummaryCancelled,
    SummaryTruncated,
    SummaryUnavailable,
    note_fallback,
    summarize,
)

Answer = tuple[int, dict[str, object]]


class Request(Protocol):
    """What the route needs of the store's HTTP handler: its headers, the body stream and the connection (to see whether the page hung up)."""

    @property
    def headers(self) -> Message: ...

    @property
    def rfile(self) -> BufferedIOBase: ...

    @property
    def connection(self) -> socket.socket: ...


def handle_request(request: Request, providers: Providers | None, summary_server: OnDemandServer | None, summary_url: str | None, lane: SmallLane | None,
                   token_ok: Callable[[], bool]) -> Answer:
    """The content type is checked before the body (415), then `handle` runs. While it waits on the small model it asks whether the page has hung up."""
    if request.headers.get("content-type", "").split(";")[0].strip() != "application/json":
        return 415, {"error": "content-type must be application/json"}
    return handle(lambda: request.rfile.read(int(request.headers.get("content-length", 0))), providers, summary_server, summary_url, lane,
                  lambda: has_hung_up(request.connection), token_ok)


def handle(
    read_body: Callable[[], bytes],
    providers: Providers | None,
    summary_server: OnDemandServer | None,
    summary_url: str | None,
    lane: SmallLane | None = None,
    client_gone: Callable[[], bool] | None = None,
    token_ok: Callable[[], bool] = lambda: True,
) -> Answer:
    """`lane`, `client_gone` and `token_ok` come from server.py. Without `background` the call is the person's own: it takes the lane first (cancelling a draft). With
    `background: true` (a draft, C-23) the page token is needed and ONLY the small local model may write: any other writer, no small model, or a taken lane is a 409 that
    names its `reason`, and no provider is started."""
    try:
        body = json.loads(read_body())
        messages, prompt = body["messages"], body["prompt"]
        if not isinstance(messages, list) or not isinstance(prompt, str) or not prompt.strip():
            raise ValueError("need messages (a list) and prompt (text)")
        background = body.get("background") is True
    except (ValueError, KeyError, json.JSONDecodeError) as error:
        return 400, {"error": f"bad request: {error}"}
    chosen = providers.current() if providers is not None else {"provider": "local-small", "model": ""}
    if background:
        if not token_ok():
            return 403, {"error": TOKEN_MESSAGE}
        if chosen["provider"] != "local-small":
            return 409, {"error": "a background summary is only written by the small local model", "reason": "not-local"}
        if summary_server is None and summary_url is None:
            return 409, {"error": "no small summary model is set up", "reason": "no-small-model"}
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
        with (lane.background() if background else lane.foreground(gone=client_gone)) if lane is not None else contextlib.nullcontext():
            if summary_server is not None:  # load the small model now, unload it when idle
                with summary_server.use() as url:
                    result = summarize(url, messages, prompt, stop=client_gone)
            else:
                result = summarize(summary_url, messages, prompt, stop=client_gone)
    except LaneBusy as error:
        logged("busy")
        return 409, {"error": str(error), "reason": "busy"}
    except (SummaryCancelled, NobodyWaiting):
        logged("cancelled")  # the app hung up, or the person's own call took the small model: nobody is waiting for this answer
        return 409, {"error": "the summary was stopped", "reason": "cancelled"}
    except SummaryUnavailable as error:
        # "fallback" is true only when no summary model is set up at all. If one is set up and failed, the chat must not quietly switch to the big model: it would
        # block the user's chat for minutes.
        no_model = summary_server is None and summary_url is None
        logged("failed", reason=str(error)[:120])
        return 503, {"error": str(error), "fallback": no_model}
    except SummaryTruncated as error:
        if not background:  # a draft never falls back to the chat model: the count is of the person's own summaries
            note_fallback()
        logged("failed", reason=str(error)[:120])
        return 502, {"error": str(error)}
    logged("done", chars=len(result.text), prompt_tokens=result.prompt_tokens)
    return 200, {"summary": result.text, "model": result.model, "prompt_tokens": result.prompt_tokens, "wall_ms": result.wall_ms, "path": result.path}
