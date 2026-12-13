"""The arguments of `sheets_update`, checked before anything is read or sent: up to 10 cells, each ONE cell in A1 form and a plain value (never one that starts with = + - or @).

Nothing here talks to Google. A refusal is plain words the model can act on; nothing from the sheet is quoted, so no UNTRUSTED marker is needed.
"""

from __future__ import annotations

import unicodedata
from dataclasses import dataclass

from .change_record import BadValue, Value, norm_value
from .google_a1 import col_letter, parse_cells, split_range
from .google_errors import GoogleError

MAX_CELLS = 10  # the approval window lists every cell, so a change is never longer than the window can show
MAX_VALUE_CHARS = 300  # ... and shows every character of what will be written
FORMULA_REFUSED = (
    "A value cannot start with = + - or @ (or a look-alike), because a spreadsheet may read it as a formula. "
    "Write it another way (a word first, or a number as a number), or ask the person to type it in the sheet."
)
_FORMULA_STARTS = frozenset(
    "=+-@\u2212\u2795"
)  # the plain four, the real minus sign and the heavy plus (a spreadsheet may read either as one)
_FILLERS = frozenset(
    "\u3164\u2800\u034f\u115f\u1160\uffa0"
)  # blank-looking letters and joiners that are not "format" or "space" characters


def starts_like_a_formula(text: str) -> bool:
    """True when the text, once invisible characters (zero-width, BOM, word joiner, bidi marks, Hangul and braille blanks, combining marks) and leading spaces are dropped and
    full-width forms are read as plain ones, starts with = + - or @."""
    for ch in text:
        if (
            unicodedata.category(ch)
            in ("Cf", "Mn", "Me")  # invisible format characters, combining marks
            or ch.isspace()
            or ch in _FILLERS
        ):
            continue
        return unicodedata.normalize("NFKC", ch)[:1] in _FORMULA_STARTS
    return False


@dataclass(frozen=True)
class WantedCell:
    col: int
    row: int
    value: Value
    # the tab written inside `cell` ('Full time'!C296), None when there was none
    named_tab: str | None

    @property
    def a1(self) -> str:
        return f"{col_letter(self.col)}{self.row + 1}"


def _one_cell(text: object) -> tuple[str | None, int, int]:
    """'C296', '$C$296' or "'Full time'!C296" -> (tab named or None, column, row). Raises GoogleError for a range, a column, a row or anything else."""
    if not isinstance(text, str) or not text.strip():
        raise GoogleError("each cell needs `cell`: one cell in A1 form, like C296")
    tab, rest = split_range(text)
    plain = rest.strip().replace("$", "")
    if ":" in plain:
        raise GoogleError(
            f"'{plain[:40]}' is a range. Give each cell on its own, like C296 (up to {MAX_CELLS} cells)."
        )
    box = parse_cells(plain)
    if box.c0 is None or box.r0 is None or box.c1 != box.c0 or box.r1 != box.r0:
        raise GoogleError(
            f"'{plain[:40]}' is not one cell. Give a column letter and a row number, like C296."
        )
    return tab, box.c0, box.r0


def _value(raw: object, a1: str) -> Value:
    if isinstance(raw, (dict, list)):
        raise GoogleError(
            f"The value for {a1} must be text, a number, true/false or an empty text, not an object or a list."
        )
    try:
        value = norm_value(raw)
    except BadValue as error:
        raise GoogleError(f"The value for {a1}: {error}.") from None
    if isinstance(value, str):
        if len(value) > MAX_VALUE_CHARS:
            raise GoogleError(
                f"The value for {a1} is {len(value):,} characters: at most {MAX_VALUE_CHARS:,}."
            )
        if starts_like_a_formula(value):
            raise GoogleError(f"{FORMULA_REFUSED} ({a1})")
    return value


def parse_update(args: dict) -> list[WantedCell]:
    """The cells of a call, in order. Raises GoogleError."""
    raw = args.get("cells")
    if not isinstance(raw, list) or not raw:
        raise GoogleError(
            f"cells is a list of 1 to {MAX_CELLS} items, each {{cell, value}}"
        )
    if len(raw) > MAX_CELLS:
        raise GoogleError(
            f"At most {MAX_CELLS} cells per call: you gave {len(raw)}. Split them into several calls."
        )
    out: list[WantedCell] = []
    seen: set[tuple[int, int]] = set()
    for item in raw:
        if not isinstance(item, dict) or "cell" not in item or "value" not in item:
            raise GoogleError(
                'each item needs "cell" and "value" (use "" to empty a cell)'
            )
        tab, col, row = _one_cell(item["cell"])
        a1 = f"{col_letter(col)}{row + 1}"
        if (col, row) in seen:
            raise GoogleError(f"{a1} is given twice. Give each cell once.")
        seen.add((col, row))
        out.append(WantedCell(col, row, _value(item["value"], a1), tab))
    return out
