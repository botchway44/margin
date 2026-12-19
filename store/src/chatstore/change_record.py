"""A change a connector PREPARED and the person may approve: the frozen record, how it is hashed, and the values it holds.

A change is generic ("a connector prepared this; the person approves it"): it names a target, an account and cells with the value
before and the value after, and nothing here knows which service it belongs to. The record never changes once made. What the person
approves is its DIGEST, a hash of everything that matters (the account, the file, the tab, every cell's before and after, the expiry),
so a signature over the digest cannot be reused for any other change. The desktop app computes the same digest from the record it
fetches itself (desktop/schedule/change-approval.js); shared test vectors are in store/tests/vectors/change-digest-vectors.json.

Values are text, whole numbers, decimals in a range both programs write the same way, or true/false. In the digest each value is written as
a tagged text (`s:...`, `n:...`, `b:true`) so a number and a text that looks like it never hash alike, and no decimal ever depends on how a
program prints it (canonical_json refuses decimals on purpose).
"""

from __future__ import annotations

import hashlib
import math
from dataclasses import dataclass

Value = str | int | float | bool

MAX_SAFE_INTEGER = 2**53 - 1
DECIMAL_LOW, DECIMAL_HIGH = (
    1e-4,
    1e15,
)  # between these, Python and JavaScript print a decimal the same way (no exponent)
VERSION = 1
WRITE, UNDO = "write", "undo"


class BadValue(ValueError):
    """A value that cannot be written or signed exactly. The message is plain words."""


def norm_value(value: object) -> Value:
    """A cell's value in the one form used everywhere: text, a whole number, a decimal, or a bool. None is empty text. Raises BadValue."""
    if value is None:
        return ""
    if isinstance(value, bool):
        return value
    if isinstance(value, int):
        if abs(value) > MAX_SAFE_INTEGER:
            raise BadValue("a whole number that large cannot be handled exactly")
        return value
    if isinstance(value, float):
        if not math.isfinite(value):
            raise BadValue("that number is not a real number")
        if value == int(value) and abs(value) <= MAX_SAFE_INTEGER:
            return int(value)
        if not DECIMAL_LOW <= abs(value) < DECIMAL_HIGH:
            raise BadValue(
                "a decimal that small or that large cannot be handled exactly: write it as text"
            )
        return value
    if isinstance(value, str):
        return value
    raise BadValue("a value is text, a number or true/false")


def same_value(a: Value, b: Value) -> bool:
    """Equal and of the same kind (the number 1 is not the text "1", and true is not 1)."""
    return type(a) is type(b) and a == b


def encode_value(value: Value) -> str:
    """The text a value is hashed as: `s:<text>`, `b:true`, `b:false` or `n:<number>`."""
    if isinstance(value, bool):
        return "b:true" if value else "b:false"
    if isinstance(value, (int, float)):
        return f"n:{value!r}"
    return f"s:{value}"


def display_value(value: Value) -> str:
    """A value as a person sees it in the dialog and on the card (TRUE/FALSE for a bool)."""
    if isinstance(value, bool):
        return "TRUE" if value else "FALSE"
    return str(value)


@dataclass(frozen=True)
class Cell:
    a1: str  # one cell, no tab: C296
    before: Value  # what the cell held, read as FORMULA (a formula is its text, a number a number): the stale check and undo compare with it
    before_shown: (
        str  # the same cell as a person sees it (FORMATTED_VALUE): what the card shows
    )
    after: Value  # the new value exactly as it will be sent


@dataclass(frozen=True)
class Target:
    spreadsheet_id: str
    sheet_id: int
    spreadsheet_title: str
    tab_title: str
    owner_note: str  # "Owned by bob@example.com, not by ana@example.com." or ""


@dataclass(frozen=True)
class Change:
    id: str
    connector: str
    conversation: str
    account: str
    target: Target
    cells: tuple[Cell, ...]
    mode: str  # RAW
    created: int
    expires: int
    kind: str  # "write" or "undo"
    undo_of: str = ""

    def canonical(self) -> bytes:
        """The exact bytes that are hashed (shared test vectors pin them for the desktop app's recomputation)."""
        from .toolsources.base import (
            canonical_json,
        )  # here, not at the top: toolsources imports the connectors, which import the Google code that imports this module

        record = {
            "v": VERSION,
            "id": self.id,
            "connector": self.connector,
            "account": self.account,
            "spreadsheet_id": self.target.spreadsheet_id,
            "sheet_id": self.target.sheet_id,
            "tab_title": self.target.tab_title,
            "kind": self.kind,
            "mode": self.mode,
            "expires": self.expires,
            "cells": [
                [c.a1, encode_value(c.before), encode_value(c.after)]
                for c in self.cells
            ],
        }
        return canonical_json(record)

    def digest(self) -> str:
        return hashlib.sha256(self.canonical()).hexdigest()

    def to_json(self) -> dict:
        """What GET /api/changes/<id> shows about the record itself (state is added by the book). Cell contents: memory and this answer only."""
        return {
            "id": self.id,
            "connector": self.connector,
            "account": self.account,
            "kind": self.kind,
            "mode": self.mode,
            "created": self.created,
            "expires": self.expires,
            "undoOf": self.undo_of,
            "target": {
                "spreadsheetId": self.target.spreadsheet_id,
                "sheetId": self.target.sheet_id,
                "spreadsheetTitle": self.target.spreadsheet_title,
                "tabTitle": self.target.tab_title,
                "ownerNote": self.target.owner_note,
            },
            "cells": [
                {
                    "a1": c.a1,
                    "before": c.before,
                    "beforeShown": c.before_shown,
                    "after": c.after,
                }
                for c in self.cells
            ],
        }
