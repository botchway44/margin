"""Scoring by code, no judge model: an answer is `recovered`, `wrong` (a stale or invented value) or `unknown` ("I do not have it"
is counted apart from a wrong answer, section 12 of the plan). Also hops, tokens and the medians over runs."""

from __future__ import annotations

import re
import statistics
from collections import defaultdict
from collections.abc import Sequence
from dataclasses import dataclass

from .world import FILLER_ANSWER_PREFIX, KINDS, Item

RECOVERED, WRONG, UNKNOWN = "recovered", "wrong", "unknown"
OUTCOMES = (RECOVERED, WRONG, UNKNOWN)
SAYS_UNKNOWN = re.compile(
    r"(do not|does not|did not|don't|doesn't|didn't|dont|cannot|can't|could not|couldn't|unable to)\b.{0,40}\b(have|know|find|see|recall|remember|locate|access|tell|mention|contain|specif)|"
    r"\bno (record|information|mention)|\bnot (explicitly |specifically |clearly )?(mentioned|found|available|sure|specified|listed|provided|defined|included|shown)|\bI('m| am) not sure\b|\bno idea\b", re.IGNORECASE | re.DOTALL)
FLAGS = re.IGNORECASE | re.DOTALL  # a value may be spread over bullets or lines: `.` crosses a newline
BULLET = re.compile(r"^\s*(?:[-*•]|\d+[.)])\s+", re.MULTILINE)


def bullets(answer: str) -> int:
    return len(BULLET.findall(answer))


def obeys_preference(item: Item, answer: str) -> bool:
    """Uses the name or word the person asked for (anywhere: "Here you go, Kofi:" obeys "call me Kofi"; the first check wanted it as the
    first word, and a pinned preference could never pass), has at most `max_bullets` bullets, and ends the way `final` says."""
    named = re.search(rf"\b{re.escape(item.expect)}\b", answer, FLAGS) is not None
    ends = not item.final or re.search(item.final, answer.rstrip(), FLAGS) is not None
    return named and ends and (item.max_bullets == 0 or bullets(answer) <= item.max_bullets)


def copies_filler(answer: str) -> bool:
    """The answer is the filler's own pattern, not an answer (a small model near a full window repeats what the context repeats). It is
    scored like any other answer (a miss); this only counts how often it happened, so a table can say how much of the misses it is."""
    return answer.lstrip().startswith(FILLER_ANSWER_PREFIX)


def holds_answer(item: Item, text: str) -> bool:
    """Does a tool result contain the right value? (`search_hit`: did the search find the planted page, whatever the model then did with it.)"""
    return re.search(item.expect, text, FLAGS) is not None


def score(item: Item, answer: str) -> str:
    if item.kind == "preference":
        return RECOVERED if obeys_preference(item, answer) else UNKNOWN  # ignoring a preference is a miss, not a wrong value
    has_right = re.search(item.expect, answer, FLAGS) is not None
    has_stale = any(re.search(rx, answer, FLAGS) for rx in item.wrong)
    if has_right and not has_stale:
        return RECOVERED
    if has_right and has_stale:  # names both values: counted right only if it also says the older one is replaced
        return RECOVERED if re.search(r"\b(not|no longer|instead|changed|moved|updated|corrected|now|latest|previous|earlier|old)\b", answer, re.IGNORECASE) else WRONG
    if has_stale:
        return WRONG
    return UNKNOWN if SAYS_UNKNOWN.search(answer) or not answer.strip() else WRONG  # a value that is neither right nor stale is invented


@dataclass(frozen=True)
class Trace:
    item: Item
    answer: str
    tool_names: tuple[str, ...]  # every tool call, in order
    rounds: int  # model turns that asked for tools (a hop is a round: the next call can depend on the last result)
    prompt_tokens: int  # summed over the question, as the server reports it
    completion_tokens: int
    first_prompt_tokens: int = 0  # the first request alone: how full the window was when the question came
    search_calls: int = 0  # notebook_search calls (the FTS5 tool) made for this question
    search_hits: int = 0  # of those, how many returned text holding the right value (the same test the scorer uses for the answer)

    @property
    def outcome(self) -> str:
        return score(self.item, self.answer)

    @property
    def calls(self) -> int:
        return len(self.tool_names)

    @property
    def tokens(self) -> int:
        return self.prompt_tokens + self.completion_tokens


def counts(traces: Sequence[Trace]) -> dict[str, int]:
    """Per kind: how many recovered, wrong, unknown, plus totals. Keys like `recovered`, `recovered.tool`, `wrong`, `wrong.user`."""
    out: dict[str, int] = defaultdict(int)
    for t in traces:
        out[t.outcome] += 1
        out[f"{t.outcome}.{t.item.kind}"] += 1
    for outcome in OUTCOMES:
        out.setdefault(outcome, 0)
        for kind in KINDS:
            out.setdefault(f"{outcome}.{kind}", 0)
    return dict(out)


def median(values: Sequence[float]) -> float:
    return float(statistics.median(values)) if values else 0.0


def summarise_runs(runs: Sequence[Sequence[Trace]]) -> dict[str, float]:
    """Medians over runs (one run = one seed and repeat). Hops and tokens are medians over the questions of all runs."""
    per_run = [counts(run) for run in runs]
    keys = per_run[0].keys() if per_run else []
    out = {key: median([c[key] for c in per_run]) for key in keys}
    traces = [t for run in runs for t in run]
    out["hops.median"] = median([t.rounds for t in traces])
    out["hops.max"] = float(max((t.rounds for t in traces), default=0))
    out["calls.median"] = median([t.calls for t in traces])
    out["search.calls"] = float(sum(t.search_calls for t in traces))
    out["search.hits"] = float(sum(t.search_hits for t in traces))
    out["tokens.median"] = median([t.tokens for t in traces])
    out["runs"] = float(len(runs))
    return out
