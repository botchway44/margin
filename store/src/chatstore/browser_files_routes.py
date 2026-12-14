"""The HTTP side of browser downloads (browser_files.py): the desktop app, which saved a download under a random name in `<data>/cache/downloads-in/`, asks the store to move it.

    POST /api/chats/<chat>/browser-downloads        {staged, name, host, contentType?}  -> {ok, path, abs, name, size, type, host, notOpened, textCopy?, note?} or {ok: false, refused}
    POST /api/browser-downloads                     the same, for a tab no chat drove: saved in the app's own folder, which no model's tools reach
    POST /api/chats/<chat>/browser-downloads/text   {name, text}: a text copy of a saved PDF, made by the page (pdf.js), stored next to it

Each function returns (status, body). A cap that stops a download is a 200 with `refused`: one plain sentence the model can read. A request that is not a download is a 400.
The writes need the page token (server.py checks it).
"""

from __future__ import annotations

import json

from . import browser_files
from .chatdirs import ChatDirs

MAX_BODY = 20_000
MAX_TEXT_BODY = 2_300_000
ACTIONS = ("save", "text")


def get(dirs: ChatDirs | None, conv: str) -> tuple[int, dict]:
    """GET /api/chats/<chat>/browser-downloads: where each saved download came from, `{files: {name: {host, type, notOpened}}}` (the page reads the host for the fence label)."""
    if dirs is None:
        return 404, {"error": "Downloads are not enabled."}
    try:
        return 200, {"files": browser_files.listing(dirs, conv)}
    except browser_files.BadRequest as error:
        return 400, {"error": str(error)}


def max_body(action: str) -> int:
    return MAX_TEXT_BODY if action == "text" else MAX_BODY


def post(dirs: ChatDirs | None, conv: str | None, action: str, raw: bytes) -> tuple[int, dict]:
    if dirs is None:
        return 404, {"error": "Downloads are not enabled."}
    try:
        body = json.loads(raw or b"{}")
    except (ValueError, UnicodeDecodeError):
        return 400, {"error": "The request was not readable."}
    if not isinstance(body, dict):
        return 400, {"error": "The request was not readable."}
    try:
        if action == "text":
            if conv is None:
                return 400, {"error": "That is not a chat."}
            return 200, browser_files.save_text(dirs, conv, name=body.get("name"), text=body.get("text"))
        return 200, browser_files.save(dirs, conv, staged=body.get("staged"), name=body.get("name"), host=body.get("host"), content_type=body.get("contentType", ""))
    except browser_files.BadRequest as error:
        return 400, {"error": str(error)}
