"""The HTTP side of the Memory page (memory_page.py): GET /api/memory/{about,chats,chat,text,part,words} and POST /api/memory/me-note.

Each function returns (status, body). A name the page does not know is 400 with plain words, something that is not there is 404, a save over a note that
changed is 409. The chat names come from the chat database through `names`, so a chat that was deleted has no name: it is listed only while it still holds a note or a stored part.
"""

from __future__ import annotations

import json
from collections.abc import Callable
from urllib.parse import parse_qs

from . import files_page, memory_page
from .chatdirs import ChatDirs
from .limits import MEMORY_PAGE_SIZE

Names = Callable[[list[str]], dict[str, str]]
MAX_BODY = 200_000


def _first(query: dict[str, list[str]], name: str) -> str | None:
    return query.get(name, [None])[0]


def _number(value: str | None, default: int) -> int:
    return int(value) if value is not None and value.lstrip("-").isdigit() else default


def _named(names: Names, conv: str | None, body: dict) -> dict:
    """Add `chatName` (the chat's name, or None once it was deleted) so a page can say which chat it belongs to. The id was already checked by the call that made `body`."""
    return {**body, "chatName": (names([conv]).get(conv) or None) if conv else None}


def get(dirs: ChatDirs | None, names: Names, route: str, query_string: str) -> tuple[int, dict]:
    if dirs is None:
        return 404, {"error": "the Memory page is not enabled"}
    query = parse_qs(query_string)
    try:
        if route == "about":
            return 200, memory_page.about(dirs)
        if route == "chats":
            return 200, memory_page.chats(dirs, names, _first(query, "cursor"), _number(_first(query, "limit"), MEMORY_PAGE_SIZE))
        if route == "chat":
            return 200, memory_page.chat_with_name(dirs, _first(query, "conv"), names)
        if route == "text":
            return 200, _named(names, _first(query, "conv"), memory_page.text(dirs, _first(query, "scope"), _first(query, "conv"), _first(query, "key")))
        if route == "part":
            return 200, _named(names, _first(query, "conv"), memory_page.part(dirs, _first(query, "conv"), _first(query, "id")))
        if route == "words":
            return 200, _named(names, _first(query, "conv"), memory_page.words(dirs, _first(query, "conv"), _first(query, "id"), _number(_first(query, "offset"), 0)))
        if route == "files":
            return 200, _named(names, _first(query, "conv"), files_page.files(dirs, _first(query, "conv")))
        if route == "file":
            return 200, _named(names, _first(query, "conv"), files_page.file(dirs, _first(query, "conv"), _first(query, "path")))
        if route == "version":
            return 200, _named(names, _first(query, "conv"), files_page.version(dirs, _first(query, "conv"), _first(query, "path"), _first(query, "n")))
    except memory_page.BadRequest as error:
        return 400, {"error": str(error)}
    except memory_page.NotFound as error:
        return 404, {"error": str(error)}
    except OSError:
        return 500, {"error": "the folder could not be read"}
    return 404, {"error": "no such page"}


def save_me_note(dirs: ChatDirs | None, raw: bytes) -> tuple[int, dict]:
    if dirs is None:
        return 404, {"error": "the Memory page is not enabled"}
    try:
        body = json.loads(raw or b"{}")
    except (ValueError, UnicodeDecodeError):
        return 400, {"error": "the request was not readable"}
    if not isinstance(body, dict):
        return 400, {"error": "the request was not readable"}
    try:
        return 200, memory_page.save_me_note(dirs, body.get("key"), body.get("text"), body.get("base"))
    except memory_page.BadRequest as error:
        return 400, {"error": str(error)}
    except memory_page.Conflict as error:
        return 409, {"error": str(error)}
    except OSError:
        return 500, {"error": "the note could not be saved"}
