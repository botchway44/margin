"""Measurement only (docs/plans/quote-check-drop-rate.md, "Step A"): would the candidate looser quote match (V3) have kept a fact the strict check dropped?

V3 finds the quote in ONE part of the transcript after both sides are folded: case, Unicode form (NFKC), curly quotes to straight, every dash and the minus sign to
one `-`, runs of spaces to one. It keeps the part's OWN characters as the quote, then runs the same rules as the strict check on them (length, numbers held whole with
well-formed thousands commas equal to the plain number, content words, negations). Nothing here changes what is kept or stored: the answer is a yes/no that
`tree_nodes.with_model` counts as `fuzzy_would_keep` in the log line (numbers only).
"""

from __future__ import annotations

import re
import unicodedata

from .limits import NODE_FACT_QUOTE_CHARS, NODE_QUOTE_MIN_CHARS
from .tree_facts import _TOKEN, _cut, _held, negations, norm, sections, supported

_QUOTES = {"‘": "'", "’": "'", "‚": "'", "‛": "'", "“": '"', "”": '"', "„": '"', "‟": '"'}
_DASHES = frozenset("‐‑‒–—―−﹘﹣－-")
_THOUSANDS = re.compile(r"(?<![\d,.])\d{1,3}(?:,\d{3})+(?![\d]|,\d|\.\d*,)")


def _fold(text: str) -> tuple[str, list[tuple[int, int]]]:
    """The folded text and, for each folded character, the (start, end) of the original characters it came from."""
    out: list[str] = []
    spans: list[tuple[int, int]] = []
    at = 0
    commas = {m.start() + i for m in _THOUSANDS.finditer(text) for i, c in enumerate(m.group(0)) if c == ","}  # well-formed thousands commas: 1,200 folds to 1200
    while at < len(text):
        char = text[at]
        if at in commas:
            at += 1
            continue
        if char.isspace():
            end = at
            while end < len(text) and text[end].isspace():
                end += 1
            if out and out[-1] != " ":
                out.append(" ")
                spans.append((at, end))
            at = end
            continue
        if char in _DASHES:
            end = at
            while end < len(text) and text[end] in _DASHES:
                end += 1
            out.append("-")
            spans.append((at, end))
            at = end
            continue
        for piece in unicodedata.normalize("NFKC", _QUOTES.get(char, char)).casefold():
            out.append(piece)
            spans.append((at, at + 1))
        at += 1
    return "".join(out), spans


def _plain(text: str) -> str:
    """Thousands commas of well-formed numbers removed (1,200 -> 1200): the only number rewrite V3 allows."""
    return _THOUSANDS.sub(lambda m: m.group(0).replace(",", ""), text)


def fuzzy_would_keep(raw: object, transcript: str) -> bool:
    """True when the candidate V3 matcher would keep this model fact. Never used to keep anything."""
    if not isinstance(raw, dict):
        return False
    text, quote = raw.get("text"), raw.get("quote")
    if not isinstance(text, str) or not isinstance(quote, str):
        return False
    text = norm(text)
    wanted, _ = _fold(norm(quote))
    if not text or len(norm(quote)) < NODE_QUOTE_MIN_CHARS or not wanted:
        return False
    for _, body in sections(transcript):
        folded, spans = _fold(body)
        at = folded.find(wanted)
        if at < 0:
            continue
        saved = norm(body[spans[at][0]: spans[at + len(wanted) - 1][1]])
        if len(saved) > NODE_FACT_QUOTE_CHARS:
            saved = _cut(saved, NODE_FACT_QUOTE_CHARS)
        if len(saved) < NODE_QUOTE_MIN_CHARS:
            continue
        held, claim = _plain(saved), _plain(text)
        if any(not _held(token, held) for token in _TOKEN.findall(claim) if any(c.isdigit() for c in token)):
            continue
        if supported(text, saved) and negations(text) == negations(saved):
            return True
    return False
