"""Embedding pieces the model may refuse (C-506). 900 characters is usually under bge-small's 512 tokens, but a text of numbers or symbols is not: llama-server then refuses the WHOLE request.
`fit` asks once; only when the server says "too long" does it split: first the request (to find the piece), then the piece itself in halves, until it fits. Nothing else changes:
a piece that fits is embedded exactly as before (same text, same vector), and the server's own answer decides, so no token count is guessed here."""

from __future__ import annotations

from array import array
from collections.abc import Callable, Sequence
from dataclasses import dataclass

from .hybrid_embedder import EmbeddingUnavailable, InputTooLarge

MIN_CUT_CHARS = 100  # a piece this short that the model still refuses is skipped, not cut again

Embed = Callable[[list[str]], list[array[float]]]
Part = tuple[str, array[float]]  # (the text that was embedded, its vector)


@dataclass
class Fitted:
    per_text: list[list[Part]]  # for each text asked, the parts that were embedded, in order (empty: skipped)
    skipped: int = 0


def halves(text: str) -> tuple[str, str]:
    """Cut at the space nearest the middle (pieces are words joined by single spaces); a single long word is cut at its middle."""
    middle = len(text) // 2
    left, right = text.rfind(" ", 0, middle + 1), text.find(" ", middle)
    spaces = [i for i in (left, right) if i > 0]
    if not spaces:
        return text[:middle], text[middle:]
    cut = min(spaces, key=lambda i: abs(i - middle))
    return text[:cut], text[cut + 1 :]


def fit(embed: Embed, texts: Sequence[str], stopping: Callable[[], bool] = lambda: False) -> Fitted:
    """Vectors for every text, cutting only what the model refuses as too long. `EmbeddingUnavailable` and other errors pass through. When `stopping` is true the result is short: the caller checks."""
    if stopping():
        return Fitted([])
    try:
        vectors = embed(list(texts))
    except InputTooLarge:
        return _split(embed, texts, stopping)
    if len(vectors) != len(texts):
        raise EmbeddingUnavailable("the embedder returned a different number of vectors")
    return Fitted([[(text, vector)] for text, vector in zip(texts, vectors)])


def _split(embed: Embed, texts: Sequence[str], stopping: Callable[[], bool]) -> Fitted:
    if len(texts) > 1:
        middle = len(texts) // 2
        first, second = fit(embed, texts[:middle], stopping), fit(embed, texts[middle:], stopping)
        return Fitted(first.per_text + second.per_text, first.skipped + second.skipped)
    text = texts[0]
    if len(text) <= MIN_CUT_CHARS:
        return Fitted([[]], 1)
    left, right = halves(text)
    cut = fit(embed, [left, right], stopping)
    if len(cut.per_text) != 2:  # stopping
        return Fitted([])
    return Fitted([cut.per_text[0] + cut.per_text[1]], cut.skipped)
