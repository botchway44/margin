"""The name a downloaded file is saved under (docs/plans/browser-downloads.md, point 3).

The name comes from the page (Content-Disposition or the address), so it is a stranger's text: only its last path part is kept, control, invisible
and direction characters and `/ \\ :` go, leading and trailing dots and spaces go (no hidden file, no `..`), and it is clipped to 120 characters
with its ending kept. When nothing is left the name is `download`.
"""

from __future__ import annotations

import os
import unicodedata

MAX_NAME = 120
MAX_ENDING = 20
FALLBACK = "download"
# control (Cc), format and direction (Cf), surrogates, private use, unassigned, line and paragraph separators
_DROPPED = frozenset({"Cc", "Cf", "Cs", "Co", "Cn", "Zl", "Zp"})


def clean_name(raw: object) -> str:
    text = raw if isinstance(raw, str) else ""
    last = text.replace("\\", "/").split("/")[-1]
    kept = "".join(ch for ch in last if unicodedata.category(ch) not in _DROPPED and ch != ":")
    kept = kept.strip(" .").lstrip(" .")
    if not kept:
        return FALLBACK
    if len(kept) > MAX_NAME:
        stem, ending = os.path.splitext(kept)
        ending = ending if 1 < len(ending) <= MAX_ENDING else ""
        kept = stem[: MAX_NAME - len(ending)].rstrip(" .") + ending
    return kept or FALLBACK


def numbered(name: str, number: int) -> str:
    """`report.csv` -> `report (2).csv`, keeping the ending and the 120-character limit."""
    stem, ending = os.path.splitext(name)
    if not stem:
        stem, ending = name, ""
    tail = f" ({number})"
    return stem[: MAX_NAME - len(ending) - len(tail)] + tail + ending
