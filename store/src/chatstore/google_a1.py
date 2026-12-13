"""A1 notation and spreadsheet links for the Sheets tools: column letters, tab-name quoting, ranges, pasted URLs. No network, no state."""

from __future__ import annotations

import re
import urllib.parse
from dataclasses import dataclass

from .google_errors import GoogleError

SPREADSHEET_ID = re.compile(r"^[A-Za-z0-9_\-]{1,128}$")
_URL_PATH = re.compile(r"^/spreadsheets/(?:u/\d+/)?d/([A-Za-z0-9_\-]{1,128})(?:/|$)")
_CELLS = re.compile(r"^([A-Za-z]{0,3})(\d{0,7})(?::([A-Za-z]{0,3})(\d{0,7}))?$")
_GID = re.compile(r"(?:^|[&#?])gid=(\d{1,12})(?:&|$)")


def col_letter(index: int) -> str:
    """0 -> A, 25 -> Z, 26 -> AA."""
    out = ""
    n = index + 1
    while n > 0:
        n, rest = divmod(n - 1, 26)
        out = chr(65 + rest) + out
    return out


def col_index(letters: str) -> int:
    """A -> 0, AA -> 26."""
    n = 0
    for ch in letters.upper():
        n = n * 26 + ord(ch) - 64
    return n - 1


def quote_tab(name: str) -> str:
    """A tab name as A1 notation wants it: in single quotes, with each single quote inside doubled ('Jon''s data')."""
    return "'" + name.replace("'", "''") + "'"


@dataclass(frozen=True)
class Box:
    """A block of cells, zero-based and inclusive. None means open on that side (a whole column or row)."""
    c0: int | None
    r0: int | None
    c1: int | None
    r1: int | None

    def a1(self) -> str:
        def one(c: int | None, r: int | None) -> str:
            return (col_letter(c) if c is not None else "") + (str(r + 1) if r is not None else "")
        start, end = one(self.c0, self.r0), one(self.c1, self.r1)
        return start if start == end else f"{start}:{end}"

    def touches(self, other: Box) -> bool:
        def over(a0: int | None, a1: int | None, b0: int | None, b1: int | None) -> bool:
            return (a1 is None or b0 is None or a1 >= b0) and (b1 is None or a0 is None or b1 >= a0)
        return over(self.c0, self.c1, other.c0, other.c1) and over(self.r0, self.r1, other.r0, other.r1)


def parse_cells(text: str) -> Box:
    """"A1:O50", "A:C", "5:10", "A296" -> a Box. Raises GoogleError for anything else."""
    match = _CELLS.match(text.strip())
    lone = match is not None and match.group(3) is None and match.group(4) is None
    if not match or not (match.group(1) or match.group(2)) or (lone and not (match.group(1) and match.group(2))):  # one cell needs a letter AND a number: a lone "A" or "2024" is a tab name
        raise GoogleError(f"'{text.strip()[:60]}' is not a cell range. Use A1 notation, e.g. A1:O50, A:C or A296:O296")
    l0, n0, l1, n1 = (g or "" for g in match.groups())
    if ":" not in text:
        l1, n1 = l0, n0
    if n0 == "0" or n1 == "0":
        raise GoogleError(f"'{text.strip()[:60]}' is not a cell range. Row numbers start at 1")

    def col(letters: str) -> int | None:
        return col_index(letters) if letters else None

    def row(digits: str) -> int | None:
        return int(digits) - 1 if digits else None
    return Box(col(l0), row(n0), col(l1), row(n1))


def split_range(text: str) -> tuple[str | None, str]:
    """"'Jon''s data'!A1:D5" -> ("Jon's data", "A1:D5"); "Full time!A:C" -> ("Full time", "A:C"); "A1:B2" -> (None, "A1:B2"); "Full time" -> (None, "Full time")."""
    raw = text.strip()
    if raw.startswith("'"):
        name, i = "", 1
        while i < len(raw):
            if raw[i] == "'":
                if raw[i + 1:i + 2] == "'":
                    name += "'"
                    i += 2
                    continue
                break
            name += raw[i]
            i += 1
        else:
            raise GoogleError("that range has an opening quote but no closing quote around the tab name")
        rest = raw[i + 1:]
        if rest and not rest.startswith("!"):
            raise GoogleError("after the quoted tab name comes ! and the cells, e.g. 'Full time'!A1:O50")
        return name, rest[1:]
    if "!" in raw:
        name, _, cells = raw.rpartition("!")
        return name, cells
    return None, raw


def parse_ref(value: object) -> tuple[str, int | None]:
    """A spreadsheet id, or a pasted docs.google.com link, -> (id, gid or None). The link is parsed, never fetched."""
    text = value.strip() if isinstance(value, str) else ""
    if not text:
        raise GoogleError("a spreadsheet is needed: the id from drive_search, or the link as pasted from the browser")
    if "/" not in text and "." not in text:
        if not SPREADSHEET_ID.match(text):
            raise GoogleError("that is not a spreadsheet id")
        return text, None
    parts = urllib.parse.urlsplit(text if "://" in text else f"https://{text}")
    match = _URL_PATH.match(parts.path)
    if (parts.hostname or "").lower() != "docs.google.com" or parts.scheme not in ("http", "https") or not match:
        raise GoogleError("that is not a Google Sheets link (expected https://docs.google.com/spreadsheets/d/<id>/...)")
    gid = _GID.search(parts.query) or _GID.search(parts.fragment)
    return match.group(1), int(gid.group(1)) if gid else None
