"""The read channel: a request that carries `x-margin-access: read` may only read (C-184).

The assistant's read tools (search_chats, the notebook tools) send this mark. The store then refuses every write on that
channel, so a bug that makes a read tool write is refused here, not only by a check inside the page. The list of allowed
POSTs is short and everything else is refused, so a write route added later is refused without anyone listing it.
This is a mark, not a secret: it guards against bugs, not against a program that leaves the mark off.
"""

from __future__ import annotations

from collections.abc import Mapping

from .db import TABLES

HEADER = "x-margin-access"
READ = "read"

# the only POSTs that read: /api/<table>/get and /api/<table>/query on a stored table
READ_POST_ACTIONS = frozenset({"get", "query"})

REFUSED_TEXT = "This request was sent as read-only, so the store did not change anything."
BAD_VALUE_TEXT = "x-margin-access can only be 'read'."


def check(headers: Mapping[str, str] | object, method: str, parts: list[str]) -> tuple[int, dict[str, str]] | None:
    """None when the request may go on; else the (status, body) to answer with.

    `parts` is the path split on "/". GETs pass: they never write through their route. No mark: nothing changes.
    """
    getter = getattr(headers, "get", None)
    value = getter(HEADER) if callable(getter) else None
    if value is None:
        return None
    if str(value).strip().lower() != READ:
        return 400, {"error": BAD_VALUE_TEXT}
    if method == "POST" and len(parts) == 3 and parts[0] == "api" and parts[1] in TABLES and parts[2] in READ_POST_ACTIONS:
        return None
    return 403, {"error": REFUSED_TEXT}
