"""The app page's token: the one check every route that changes something or reads private text makes (header x-margin-ui, handed out by GET /api/ui-token).

The store makes a new token at every start and gives it only to an allowed page origin. A request without it, with an empty one or with a wrong one is refused
with the same 403 everywhere, so a page on another site (or another program on this machine) cannot make those requests.
"""

from __future__ import annotations

import hmac

HEADER = "x-margin-ui"
MESSAGE = "this needs the app page's token (x-margin-ui)"


def matches(supplied: str | None, expected: str) -> bool:
    """True only when the request sent the token. A missing or empty header never matches (fail closed), whatever `expected` is; the comparison takes the same time
    wherever the two differ."""
    if not supplied or not expected:
        return False
    return hmac.compare_digest(supplied.encode(), expected.encode())
