"""The HTTP side of "Needs you" (needs_you.py, updates.py): GET /api/updates/needs?limit=N and POST /api/updates/<id>/handle {how, until?}.

Each function returns (status, body). `how` is done, opened or later; Later needs `until` (epoch seconds, in the next 7 days: the page works
out "tomorrow 08:00", the store only checks the bound against its own clock). The errors are plain sentences a person can read: a bad request is
400, an update that is not there is 404. The POST needs the page token and JSON (server.py checks both before calling this).
"""

from __future__ import annotations

import json
from urllib.parse import parse_qs

from .pager import clamp_limit
from .updates import UPDATE_ID, Updates

DEFAULT_LIMIT = 3
MAX_LIMIT = 50
MAX_BODY = 4096
GONE = "That update is gone."
BAD_BODY = "That request was not understood."


def needs(updates: Updates | None, query: str) -> tuple[int, dict]:
    """GET /api/updates/needs: the newest open urgent items and the count of ALL of them."""
    if updates is None:
        return 404, {"error": "updates are not enabled"}
    try:
        limit = clamp_limit(parse_qs(query).get("limit", [None])[0], DEFAULT_LIMIT, MAX_LIMIT)
    except ValueError as error:
        return 400, {"error": str(error)}
    return 200, updates.needs(limit)


def handle(updates: Updates | None, update_id: str, raw: bytes) -> tuple[int, dict]:
    """POST /api/updates/<id>/handle: answer one update. 200 with the updated item."""
    if updates is None:
        return 404, {"error": "updates are not enabled"}
    if not UPDATE_ID.match(update_id):
        return 404, {"error": GONE}
    try:
        body = json.loads(raw or b"{}")
    except (ValueError, UnicodeDecodeError):
        return 400, {"error": BAD_BODY}
    if not isinstance(body, dict):
        return 400, {"error": BAD_BODY}
    how, until = body.get("how"), body.get("until")
    try:
        item = updates.handle(update_id, how if isinstance(how, str) else "", until if isinstance(until, (int, float)) else None)
    except ValueError as error:
        return 400, {"error": str(error)}
    return (200, item) if item is not None else (404, {"error": GONE})
