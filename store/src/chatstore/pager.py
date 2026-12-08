"""Pages for every list: an opaque cursor, a hard limit, and a stable newest-first order.

A cursor is the sort key of the last row the person was shown (base64 of a small JSON list), never a row number,
so a row added or removed between two pages does not move the next page. Callers see only the string.
"""

from __future__ import annotations

import base64
import binascii
import json
from collections.abc import Callable

DEFAULT_PAGE = 50
MAX_PAGE = 200


class BadCursor(ValueError):
    """The cursor did not come from this store."""


def clamp_limit(value: object, default: int = DEFAULT_PAGE, maximum: int = MAX_PAGE) -> int:
    """A page size from a request: blank means the default, too big is cut to the maximum, below 1 is refused."""
    if value is None or value == "":
        return default
    try:
        number = int(str(value))
    except ValueError as error:
        raise ValueError("limit must be a whole number") from error
    if number < 1:
        raise ValueError("limit must be at least 1")
    return min(number, maximum)


def encode_cursor(key: list[object]) -> str:
    return base64.urlsafe_b64encode(json.dumps(key, separators=(",", ":")).encode()).decode().rstrip("=")


def decode_cursor(token: str) -> list[object]:
    try:
        key = json.loads(base64.urlsafe_b64decode(token + "=" * (-len(token) % 4)))
    except (ValueError, binascii.Error) as error:
        raise BadCursor("that page marker is not valid; start the list again") from error
    if not isinstance(key, list) or not key:
        raise BadCursor("that page marker is not valid; start the list again")
    return key


def not_newer(value: object, marker: object) -> bool:
    """`value <= marker` for two sort values of the same kind (both numbers or both text); anything else is a bad cursor."""
    if isinstance(value, (int, float)) and isinstance(marker, (int, float)) and not isinstance(value, bool) and not isinstance(marker, bool):
        return value <= marker
    if isinstance(value, str) and isinstance(marker, str):
        return value <= marker
    raise BadCursor("that page marker is not valid; start the list again")


def paginate(
    newest_first: list[dict], key: Callable[[dict], list[object]], limit: int, cursor: str | None
) -> tuple[list[dict], str | None]:
    """A page of rows already newest first. `key` is a [sort value, id] pair; the cursor is the pair of the last row shown.

    The next page starts after that row. If the row has since been deleted, it starts at the first row whose sort value
    is not newer, so nothing is shown twice and nothing newer than the cursor is skipped. Rows with the same sort value
    keep the order they came in."""
    start = 0
    if cursor:
        after = decode_cursor(cursor)
        if len(after) != 2:
            raise BadCursor("that page marker is not valid; start the list again")
        ids = [key(r)[1] for r in newest_first]
        if after[1] in ids:
            start = ids.index(after[1]) + 1
        else:
            start = next((n for n, r in enumerate(newest_first) if not_newer(key(r)[0], after[0])), len(newest_first))
    page = newest_first[start : start + limit]
    more = start + limit < len(newest_first)
    return page, (encode_cursor(key(page[-1])) if more and page else None)
