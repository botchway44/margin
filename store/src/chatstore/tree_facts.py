"""Facts for a summary-tree node, every one with the words it came from (docs/plans/memory-v2.md section 5.2).

A fact is {kind, text, quote, src}. The quote is checked against the transcript (whitespace-normalized): a fact whose quote is not
there is DROPPED, never kept. That is the answer to a small model that embellishes. Three more guards on a model's fact:

  * the quote must be at least NODE_QUOTE_MIN_CHARS long (a one-word "quote" matches anything), and
  * the words that negate (not, never, don't ...) must be the same set in the fact's text and its quote (`negations`, shared with pins and the me/ consolidation), and
  * every number in the fact's text must be in its quote (a model that invents "48,500" under a real quote is caught). A standalone number
    (48,500, 3.5) must be in the quote as the same whole number; a name that holds a digit (Q1, OAuth2, v2, H264) is ONE token and must be in the
    quote as the same whole token, so the "1" of Q1 is never read as a number of its own and "16" is not satisfied by "v16".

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
_TOKEN = re.compile(r"\w*[^\W\d_]\w*|\d[\d,.]*\d|\d")  # a word with a letter (Q1, OAuth2) whole, else a number
_CONTENT = re.compile(r"[A-Za-z][A-Za-z'-]{2,}")
SUPPORT = 0.6  # the share of a fact's content words that must be in its quote
_SENTENCES = re.compile(r"(?<=[.!?])\s+|\n+")
_DECISION = re.compile(r"\b(we decided|we agreed|decided to|agreed to|we will use|we'll use|going with|let's use|let's go with|instead of)\b", re.I)
_RULE = re.compile(r"\b(from now on|always|never|must|must not|i prefer|please don't|do not|don't ever)\b", re.I)
_UNIT = re.compile(r"\d[\d,.]*\s?(cedis|ghs|usd|eur|gbp|dollars|euros|%|percent|kg|km|mb|gb|ms|seconds|minutes|hours|days|weeks|months|years|people|users|items)\b|[$€£]\s?\d", re.I)


STOP = frozenset("""about above after again also because been before being between both could does doing down during each from have here into just like make more most much
only other over same should some such than that their them then there these they this those through under very were what when where which while will with would your you the and for are was can
not but has had its our out use used using""".split())


NEGATIONS = frozenset({"not", "no", "never", "none", "nothing", "nobody", "nowhere", "neither", "nor", "cannot", "without", "avoid", "stop", "dont", "doesnt", "didnt", "wont",
                        "cant", "isnt", "arent", "wasnt", "werent", "shouldnt", "wouldnt", "couldnt", "havent", "hasnt", "hadnt", "mustnt", "ban", "forbid", "forbidden", "except"})
_NEG_WORD = re.compile(r"[a-z']+")


def negations(text: str) -> frozenset[str]:
    """The words that turn a statement around, in one canonical set: "don't" and "do not" are both "not"."""
    found = set()
    for word in _NEG_WORD.findall(text.lower().replace("\u2019", "'")):
        bare = word.replace("'", "")
        if bare in NEGATIONS or word.endswith("n't"):
            found.add("not" if bare.endswith("nt") or bare == "not" or bare in ("cannot", "dont", "wont", "cant") else bare)
    return frozenset(found)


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


def _held(token: str, quote: str) -> bool:
    """The token is in the quote as the same whole token (a number is not a piece of a longer number or name)."""
    return re.search(rf"(?<![\w.,]){re.escape(token)}(?![\w]|[.,]\d)", quote) is not None


def verify_why(raw: object, parts: list[tuple[str, str]], whole: str) -> tuple[Fact | None, str]:
    """(fact, "") when a model's fact can be kept, else (None, reason): quote_not_found, too_short, number, support, negation, two_parts or bad_shape."""
    if not isinstance(raw, dict):
        return None, "bad_shape"
    text, quote, kind = raw.get("text"), raw.get("quote"), raw.get("kind")
    if not isinstance(text, str) or not isinstance(quote, str):
        return None, "bad_shape"
    text, quote = norm(text), norm(quote)
    if not text or len(quote) < NODE_QUOTE_MIN_CHARS:
        return None, "too_short"
    if quote not in whole:
        return None, "quote_not_found"
    if len(quote) > NODE_FACT_QUOTE_CHARS:
        quote = _cut(quote, NODE_FACT_QUOTE_CHARS)  # a prefix of a real quote is still a real quote
    if any(not _held(token, quote) for token in _TOKEN.findall(text) if any(c.isdigit() for c in token)):
        return None, "number"  # a number or a name with a digit the quote does not hold whole is an invention
    if not supported(text, quote):
        return None, "support"  # a statement the quote does not say: a real quote under an invented claim
    if negations(text) != negations(quote):
        return None, "negation"  # the claim turns the quote around ("will not" written as "will"), or the other way
    src = source_of(quote, parts)
    if src is None:
        return None, "two_parts"  # found in the whole transcript only across two parts: not one person's words
    return {"kind": kind if isinstance(kind, str) and kind in KINDS else "fact", "text": _cut(text, NODE_FACT_TEXT_CHARS), "quote": quote, "src": src}, ""


def verify(raw: object, parts: list[tuple[str, str]], whole: str) -> Fact | None:
    """A fact a model wrote, or None when it cannot be kept. `whole` is the normalized transcript."""
    return verify_why(raw, parts, whole)[0]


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
