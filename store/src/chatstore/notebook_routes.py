"""POST /api/notebook/rebuild {conv}: rebuild a chat's notebook log from its current path in chats.db when the log is short (notebook_restore.py). Returns (status, body)."""

from __future__ import annotations

import json

from .db import Store
from .notebook import Notebook, NotebookError
from .notebook_restore import restore


def conv_of(body: object) -> str | None:
    """The chat id of a request body, or None when the body has no text id (the route answers 400 with `NO_CHAT`)."""
    conv = body.get("conv") if isinstance(body, dict) else None
    return conv if isinstance(conv, str) and conv else None


NO_CHAT = {"error": "Say which chat: the request has no chat id."}


def rebuild(notebook: Notebook, store: Store, raw: bytes) -> tuple[int, dict]:
    try:
        body = json.loads(raw or b"{}")
    except (ValueError, UnicodeDecodeError):
        return 400, {"error": "The request was not readable."}
    conv = conv_of(body)
    if conv is None:
        return 400, NO_CHAT
    try:
        return 200, restore(notebook, store, conv)
    except NotebookError as error:
        return 400, {"error": str(error)}
