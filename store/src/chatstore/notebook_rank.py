"""Word helpers for notebook search: the stop words, a plain stemmer, and the original in-memory BM25 `rank`.

Notebook search itself now runs on SQLite FTS5 (fts_files.py, PR #64). This module still supplies the STOP words
(fts.py) and the connector catalog's ranking (toolsources/catalog.py). No model runs here.
"""

from __future__ import annotations

import math
import re

WORD = re.compile(r"[a-z0-9]+")
STOP = frozenset(
    "a an and are as at be but by can did do does for from had has have how i in is it its me my of on or our so "
    "that the their them then there these they this to us was we were what when where which who why will with you your "
    "about tell said say told".split()
)
K1, B = 1.5, 0.75
USER_WEIGHT = 3.0  # a word the person typed counts this many times a word in a tool result or an answer
TOP = 8


def stem(word: str) -> str:
    """Plural and -ing/-ed endings and a final e, so apple, apples and baked/bake meet. Both the query and the pages go
    through this, so it need not give real words."""
    for end, back in (("ies", "y"), ("ing", ""), ("ed", ""), ("s", "")):
        if word.endswith(end) and len(word) - len(end) >= 3:
            word = word[: -len(end)] + back
            break
    return word[:-1] if word.endswith("e") and len(word) > 3 else word


def tokens(text: str) -> list[str]:
    return [stem(w) for w in WORD.findall(text.lower())]


def query_terms(query: str) -> list[str]:
    words = WORD.findall(query.lower())
    kept = [w for w in words if w not in STOP] or words
    return list(dict.fromkeys(stem(w) for w in kept))[:12]


def weighted_counts(parts: list[tuple[str, float]]) -> tuple[dict[str, float], float]:
    counts: dict[str, float] = {}
    length = 0.0
    for text, weight in parts:
        for t in tokens(text):
            counts[t] = counts.get(t, 0.0) + weight
            length += weight
    return counts, length


def rank(pages: dict[int, list[tuple[str, float]]], query: str) -> list[tuple[int, float]]:
    """pages: page number -> [(text, weight)]. Returns (page, score), best first, only pages with a match."""
    terms = query_terms(query)
    docs = {p: weighted_counts(parts) for p, parts in pages.items()}
    if not terms or not docs:
        return []
    n = len(docs)
    average = (sum(length for _, length in docs.values()) / n) or 1.0
    scored = []
    for page, (counts, length) in docs.items():
        score = 0.0
        for term in terms:
            tf = counts.get(term, 0.0)
            if not tf:
                continue
            df = sum(1 for c, _ in docs.values() if term in c)
            idf = math.log(1 + (n - df + 0.5) / (df + 0.5))
            score += idf * tf * (K1 + 1) / (tf + K1 * (1 - B + B * length / average))
        if score > 0:
            scored.append((page, score))
    return sorted(scored, key=lambda s: (-s[1], s[0]))


def snippet(text: str, query: str, width: int) -> str:
    """The `width` characters around the place where most of the query's words are close together."""
    terms = set(query_terms(query))
    hits = [(m.start(), stem(m.group())) for m in WORD.finditer(text.lower()) if stem(m.group()) in terms]
    if not hits:
        return " ".join(text[:width].split())
    best_at, best = hits[0][0], 0
    for at, _ in hits:
        distinct = len({t for p, t in hits if at <= p < at + width})
        if distinct > best:
            best_at, best = at, distinct
    start = max(0, best_at - width // 4)
    piece = " ".join(text[start: start + width].split())
    return ("…" if start else "") + piece
