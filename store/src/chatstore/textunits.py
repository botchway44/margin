"""One place that counts text the way a browser does, so offsets the store sends can cut the same text there."""

from __future__ import annotations


def utf16_len(text: str) -> int:
    """Length in UTF-16 units: what JavaScript's `string.length` and `slice` count (an emoji is 2, a Python str counts it as 1)."""
    return len(text.encode("utf-16-le", errors="surrogatepass")) // 2
