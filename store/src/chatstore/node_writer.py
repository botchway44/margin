"""Who writes the model part of a summary-tree node (docs/plans/memory-v2.md sections 4 and 5.2, owner decision 2026-12-09).

The default is the SMALL LOCAL model (the same one that writes compaction summaries): nothing leaves this Mac. `claude` and `codex` are an
opt-in choice the person made in the summary-writer settings (`providers.py` returns them only when they ticked "allow external"), and they
get EXACTLY the same input and the same checks as the local writer: the same prompt, the same ledger lines (a private tool's line is only its
name, because the transcript and ledger were already redacted), the same quote check on every fact. Only the transport and the size of the
window differ.
"""

from __future__ import annotations

from collections.abc import Callable, Iterator
from contextlib import AbstractContextManager, contextmanager, nullcontext
from dataclasses import dataclass

from .limits import CHARS_PER_TOKEN, NODE_INPUT_CHARS
from .ondemand import OnDemandServer
from .providers import PROVIDERS, Providers
from .small_lane import SmallLane
from .summarize import summarize

NODE_MAX_TOKENS = 1800


@dataclass(frozen=True)
class NodeWriter:
    write: Callable[[list[dict], str], str]  # (messages, instruction) -> the writer's text
    name: str
    input_chars: int
    write_within: Callable[[list[dict], str, float], str] | None = None  # the same, with a time limit in seconds (the pin observer passes its own deadline so a slow call ends)


def local_of(summary_server: OnDemandServer | None, summary_url: str | None, lane: SmallLane | None = None, label: str = "") -> Callable[[], AbstractContextManager[str]] | None:
    """How to reach the small model: the on-demand server's `use()`, or a fixed URL, or None when none is set up. With a `lane` (small_lane.py) every use is one
    background turn on it: a taken lane raises LaneBusy at once, and a person's own summary cancels the call."""
    if summary_server is not None:
        reach = summary_server.use
    elif summary_url:
        reach = lambda: nullcontext(summary_url)
    else:
        return None
    return reach if lane is None else lambda: _in_lane(lane, reach, label)


@contextmanager
def _in_lane(lane: SmallLane, reach: Callable[[], AbstractContextManager[str]], label: str = "") -> Iterator[str]:
    with lane.background(label), reach() as url:
        yield url


def make_writer(providers: Providers | None, local: Callable[[], AbstractContextManager[str]] | None) -> NodeWriter | None:
    """The writer the person chose, or the local small model, or None when there is no model to ask. `local` is a context manager that gives the small model's
    URL (it starts the model when it is loaded on demand and lets it go after); it is entered only when a node is actually written."""
    chosen = providers.current() if providers is not None else {"provider": "local-small", "model": ""}
    spec = PROVIDERS.get(chosen["provider"])
    if providers is not None and spec is not None and spec.binary and providers.available(spec.id):
        provider, model = spec.id, chosen["model"]
        limit = int((spec.input_tokens or 24_000) * CHARS_PER_TOKEN * 0.5)  # half the window: the rest is for the instruction and the answer
        return NodeWriter(lambda messages, instruction: providers.summarize(provider, model, messages, instruction)[0], provider, limit,
                          lambda messages, instruction, seconds: providers.summarize(provider, model, messages, instruction, seconds)[0])
    if local is None:
        return None

    def write(messages: list[dict], instruction: str) -> str:
        with local() as url:
            return summarize(url, messages, instruction, max_tokens=NODE_MAX_TOKENS, timeout=300).text

    def write_within(messages: list[dict], instruction: str, seconds: float) -> str:
        with local() as url:
            return summarize(url, messages, instruction, max_tokens=NODE_MAX_TOKENS, timeout=seconds).text

    return NodeWriter(write, "local-small", NODE_INPUT_CHARS, write_within)
