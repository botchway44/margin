"""Facts for a summary-tree node, every one with the words it came from (docs/plans/memory-v2.md section 5.2).

A fact is {kind, text, quote, src}. The quote is checked against the transcript (whitespace-normalized): a fact whose quote is not
there is DROPPED, never kept. That is the answer to a small model that embellishes. Two more guards on a model's fact:

  * the quote must be at least NODE_QUOTE_MIN_CHARS long (a one-word "quote" matches anything), and
  * every number in the fact's text must be in its quote (a model that invents "48,500" under a real quote is caught).

`src` is never taken from the model: code finds which part of the transcript holds the quote (user, assistant or tool).
Code makes facts too (user lines that state a decision or a rule, and tool results the ledger found a code or number in): those come
from the transcript word for word, so they need no model.
"""

from __future__ import annotations

import json
import re
from typing import TypedDict

from .ledger import LedgerEntry
from .limits import NODE_FACT_QUOTE_CHARS, NODE_FACT_TEXT_CHARS, NODE_FACTS, NODE_QUOTE_MIN_CHARS

KINDS = ("decision", "rule", "fact", "tool", "problem")
DECISION_KINDS_FOR_COUNT = ("decision", "rule")  # what the manifest counts as a decision
HEADER = re.compile(r"^## (user|assistant|tool|system|unknown)$")
CALL = re.compile(r"^## assistant: called (\S+) ?(.*)$")
_WS = re.compile(r"\s+")
_NUMBER = re.compile(r"\d[\d,.]*\d|\d")
_CONTENT = re.compile(r"[A-Za-z][A-Za-z'-]{2,}")
SUPPORT = 0.6  # the share of a fact's content words that must be in its quote
_SENTENCES = re.compile(r"(?<=[.!?])\s+|\n+")
_DECISION = re.compile(r"\b(we decided|we agreed|decided to|agreed to|we will use|we'll use|going with|let's use|let's go with|instead of)\b", re.I)
_RULE = re.compile(r"\b(from now on|always|never|must|must not|i prefer|please don't|do not|don't ever)\b", re.I)
_UNIT = re.compile(r"\d[\d,.]*\s?(cedis|ghs|usd|eur|gbp|dollars|euros|%|percent|kg|km|mb|gb|ms|seconds|minutes|hours|days|weeks|months|years|people|users|items)\b|[$€£]\s?\d", re.I)


STOP = frozenset("""about above after again also because been before being between both could does doing down during each from have here into just like make more most much
only other over same should some such than that their them then there these they this those through under very were what when where which while will with would your you the and for are was can
not but has had its our out use used using""".split())


class Fact(TypedDict):
    kind: str
    text: str
    quote: str
    src: str


def norm(text: str) -> str:
    return _WS.sub(" ", text).strip()


def sections(transcript: str) -> list[tuple[str, str]]:
    """(role, text) for each part of an episode transcript, in order. A tool call line is role `call`."""
    found: list[tuple[str, str]] = []
    role, body = "", []
    for line in transcript.split("\n"):
        header, call = HEADER.match(line), CALL.match(line)
        if header or call:
            if role:
                found.append((role, "\n".join(body).strip()))
            role, body = (header.group(1) if header else "call"), ([] if header else [line[len("## assistant: called "):]])
            continue
        if role:
            body.append(line)
    if role:
        found.append((role, "\n".join(body).strip()))
    return found


def _cut(text: str, limit: int) -> str:
    text = norm(text)
    if len(text) <= limit:
        return text
    return text[:limit].rsplit(" ", 1)[0].rstrip(",;:") if " " in text[:limit] else text[:limit]


def source_of(quote: str, parts: list[tuple[str, str]]) -> str | None:
    """Which part of the transcript holds this quote: `user`, `assistant`, `tool` (a call line counts as assistant), or None."""
    wanted = norm(quote)
    for role, text in parts:
        if wanted in norm(text):
            return "assistant" if role == "call" else role
    return None


def user_facts(parts: list[tuple[str, str]], limit: int = 6) -> list[Fact]:
    """User sentences that look like a decision, a rule or a number with a unit: their own words, nothing added."""
    found: list[Fact] = []
    seen: set[str] = set()
    for role, text in parts:
        if role != "user":
            continue
        for sentence in _SENTENCES.split(text):
            said = norm(sentence)
            if len(said) < NODE_QUOTE_MIN_CHARS or said in seen:
                continue
            kind = "decision" if _DECISION.search(said) else "rule" if _RULE.search(said) else "fact" if _UNIT.search(said) else ""
            if not kind:
                continue
            seen.add(said)
            quote = _cut(said, NODE_FACT_QUOTE_CHARS)
            found.append({"kind": kind, "text": _cut(said, NODE_FACT_TEXT_CHARS), "quote": quote, "src": "user"})
            if len(found) >= limit:
                return found
    return found


def tool_facts(entries: list[LedgerEntry], parts: list[tuple[str, str]], limit: int = 4) -> list[Fact]:
    """One fact per ledger entry whose code, path or number is in a tool result of the transcript: the quote is that result's own words around
    it (never across two parts). Failed calls first. A private entry has no facts, so it gives none."""
    results = [text for role, text in parts if role == "tool"]
    found: list[Fact] = []
    for entry in sorted(entries, key=lambda e: (e["ok"], e["n"])):
        if entry["private"] or not entry["facts"]:
            continue
        for item in entry["facts"]:
            holder = next((text for text in results if item in text), None)
            if holder is None or len(item) < 2:
                continue
            at = holder.find(item)
            quote = _cut(holder[max(0, at - 90): at + len(item) + 90], NODE_FACT_QUOTE_CHARS)
            if item not in quote:
                quote = item
            said = f"{entry['tool']} {entry['args']}: {'; '.join(entry['facts'])}".replace("  ", " ")
            found.append({"kind": "tool" if entry["ok"] else "problem", "text": _cut(said, NODE_FACT_TEXT_CHARS), "quote": quote, "src": "tool"})
            break
        if len(found) >= limit:
            break
    return found


def _stem(word: str) -> str:
    word = word.lower()
    for tail in ("ing", "ed", "es", "s"):
        if word.endswith(tail) and len(word) - len(tail) >= 3:
            return word[: -len(tail)]
    return word


def supported(text: str, quote: str) -> bool:
    """At least SUPPORT of the fact's content words (no stop words, light stemming) are in the quote."""
    words = {_stem(w) for w in _CONTENT.findall(text) if w.lower() not in STOP}
    if not words:
        return True
    have = {_stem(w) for w in _CONTENT.findall(quote)}
    return sum(1 for w in words if w in have or any(h.startswith(w) or w.startswith(h) and len(h) >= 4 for h in have)) / len(words) >= SUPPORT


# Words the loose check may skip but the strict one may not: they change what a line claims ("only", "can", "not", "should", ...).
_CLAIM_WORDS = frozenset("only should most more very can not much just also before after over under above between than other same".split())
_STRICT_WORD = re.compile(r"[^\W\d_]+")  # letters of any script: a word in another alphabet is checked like any other


def _forms(word: str) -> frozenset[str]:
    """The word and its plain endings cut off (s, es, ed, ing) when four letters or more are left: "cares" is "cares" and "care"; "careless" stays itself."""
    word = word.lower()
    cut = {word[: -len(tail)] for tail in ("ing", "ed", "es", "s") if word.endswith(tail) and len(word) - len(tail) >= 4}
    return frozenset({word, *cut})


def fully_supported(text: str, quote: str) -> bool:
    """EVERY meaningful word of the text is, as a whole word (plain endings ignored, no prefix match, hyphens and apostrophes break words, any script), in the quote, and in the quote's order. The strict form of
    `supported`, used where a line is written on the strength of the person's own words alone. A text with no meaningful word is not supported."""
    skip = STOP - _CLAIM_WORDS
    words = [w for w in _STRICT_WORD.findall(text) if len(w) >= 3 and w.lower() not in skip]
    if not words:
        return False
    ahead = [_forms(w) for w in _STRICT_WORD.findall(quote)]
    at = 0
    for w in words:  # in the quote's order: the same words swapped around ("likes country, hates jazz") say something else
        forms = _forms(w)
        while at < len(ahead) and not forms & ahead[at]:
            at += 1
        if at == len(ahead):
            return False
    return True


def verify(raw: object, parts: list[tuple[str, str]], whole: str) -> Fact | None:
    """A fact a model wrote, or None when it cannot be kept. `whole` is the normalized transcript."""
    if not isinstance(raw, dict):
        return None
    text, quote, kind = raw.get("text"), raw.get("quote"), raw.get("kind")
    if not isinstance(text, str) or not isinstance(quote, str):
        return None
    text, quote = norm(text), norm(quote)
    if not text or len(quote) < NODE_QUOTE_MIN_CHARS or quote not in whole:
        return None
    if len(quote) > NODE_FACT_QUOTE_CHARS:
        quote = _cut(quote, NODE_FACT_QUOTE_CHARS)  # a prefix of a real quote is still a real quote
    if any(not re.search(rf"(?<![\w.,]){re.escape(number)}(?![\w]|[.,]\d)", quote) for number in _NUMBER.findall(text)):
        return None  # a number the quote does not hold as a whole number is an invention
    if not supported(text, quote):
        return None  # a statement the quote does not say: a real quote under an invented claim
    src = source_of(quote, parts)
    if src is None:
        return None  # found in the whole transcript only across two parts: not one person's words
    return {"kind": kind if isinstance(kind, str) and kind in KINDS else "fact", "text": _cut(text, NODE_FACT_TEXT_CHARS), "quote": quote, "src": src}


def parse_reply(reply: str) -> dict | None:
    """The JSON object in a model's reply (it may wrap it in a code fence or add a sentence), or None."""
    start, stop = reply.find("{"), reply.rfind("}")
    if start < 0 or stop <= start:
        return None
    try:
        found = json.loads(reply[start:stop + 1])
    except ValueError:
        return None
    return found if isinstance(found, dict) else None


def merge(model: list[Fact], tools: list[Fact], users: list[Fact]) -> list[Fact]:
    """At most NODE_FACTS, no repeats: the model's best first, then what code found, so a failed model still leaves facts."""
    chosen: list[Fact] = []
    seen: set[str] = set()
    for pool in ([*model[:6], *tools[:3], *users[:3]], model[6:], tools[3:], users[3:]):
        for fact in pool:
            key = norm(fact["quote"]).lower()
            if key in seen or len(chosen) >= NODE_FACTS:
                continue
            seen.add(key)
            chosen.append(fact)
    return chosen
