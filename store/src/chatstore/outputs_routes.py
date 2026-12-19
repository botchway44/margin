"""POST /api/outputs/save {text, tool} -> {id}: a client that cut a long tool result keeps the whole text here, so `output_read` can give the rest back (digest.py).

The cut is made by the client (margin-cli, the app) when a result would overfill the model's window (agent-core `capToolResult`). Whether the text is private is decided
here, from the tool's name (privacy.py), never by the client: a connector's or an outside tool's text stays in memory only, as for results the store clips itself.
"""

from __future__ import annotations

import json
from collections.abc import Callable

from .digest import OutputStore

MAX_BODY = 32_000_000  # characters of one result, with room for the JSON around it


def save(raw: bytes, outputs: Callable[[], OutputStore], is_private: Callable[[str], bool]) -> tuple[int, dict]:
    """(status, body): 200 {id}, or 400 {error} for a body that is not {text: str, tool: str}."""
    try:
        body = json.loads(raw or b"{}")
    except ValueError:
        return 400, {"error": "bad request: send JSON"}
    text, tool = (body.get("text"), body.get("tool")) if isinstance(body, dict) else (None, None)
    if not isinstance(text, str) or not text or not isinstance(tool, str) or not tool:
        return 400, {"error": "bad request: send {text, tool}, both non-empty strings"}
    return 200, {"id": outputs().save(text, is_private(tool))}
