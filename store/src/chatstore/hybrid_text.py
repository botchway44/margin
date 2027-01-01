"""What is embedded: a text cut into pieces, and the stamp that says a vector is still current (C-445)."""

from __future__ import annotations

import hashlib

PIECE_CHARS = 900  # the largest piece (the benchmark cut at 900 characters). bge-small reads 512 tokens, so a token-dense piece can be refused: it is cut further, see hybrid_fit.py
QUERY_CHARS = 400  # a question the model refuses as too long is embedded from its first 400 characters (hybrid_embedder.py)
QUERY_PREFIX = "Represent this sentence for searching relevant passages: "  # queries only; documents get none


def pieces(text: str, size: int = PIECE_CHARS) -> list[str]:
    """The text cut at spaces into pieces of at most `size` characters (a longer single word is cut); never empty for a text with words.
    The same cut as the benchmark's `margin_bench.e2e.dense.pieces`."""
    out: list[str] = []
    piece: list[str] = []
    length = 0
    for word in text.split():
        word = word[:size]
        if piece and length + 1 + len(word) > size:
            out.append(" ".join(piece))
            piece, length = [], 0
        length += len(word) + (1 if piece else 0)
        piece.append(word)
    if piece:
        out.append(" ".join(piece))
    return out


def text_sha(text: str) -> str:
    """Stamp of one piece's text: a vector is replaced only when this changes."""
    return hashlib.sha256(text.encode()).hexdigest()[:16]


SNIPPET_CHARS = 160


def one_line(text: str, limit: int = SNIPPET_CHARS) -> str:
    """The snippet of a hit the word search did not find: its text on one line, cut at `limit` characters (the proxy's `one_line`)."""
    line = " ".join(text.split())
    return line if len(line) <= limit else line[: limit - 1] + "…"
