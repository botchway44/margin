"""The files dropped or attached in ONE chat (GET /api/chats/<chat>/attachments): name, type, size, and where each came from when the desktop app recorded it.

A row is {name, type, size, when, messageId, index, origin, folder}. `origin` is the place the person took the file from, shown as ~/... (or the plain path outside the home folder),
and `folder` is the name of the folder it was in; both are null when no path was recorded (a browser gives the page no path, and a file attached before this was kept has none).
The path is DISPLAY ONLY: it is cleaned of anything that could draw on the screen, nothing here opens it, and the page never sends it to the model.
GET /api/chats/<chat>/attachments/<messageId>/<index> serves ONE attachment's bytes out of the message itself (never from a disk path), under the same headers as a chat's own file.
The page token is needed (server.py checks it), and the read channel is refused there because that route is not in its list (read_channel.py).
"""

from __future__ import annotations

import base64
import binascii
import re
from collections.abc import Callable
from pathlib import Path

from . import artifacts
from .chatdirs import BadChatId, check_id
from .db import Store
from .workspace_files import _size, attachments_of

MAX_ORIGIN = 1000
_ANSI = re.compile(r"\x1b\[[0-?]*[ -/]*[@-~]|\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)|\x1b.")
_HIDDEN = (
    *range(0x20),
    *range(0x7F, 0xA0),
    0x2028,
    0x2029,
    *range(0x200B, 0x2010),
    *range(0x202A, 0x202F),
    *range(0x2066, 0x206A),
    0xFEFF,
)  # control, line-break, zero-width and direction characters
_UNSAFE = re.compile("[" + "".join(re.escape(chr(c)) for c in _HIDDEN) + "]")


def clean(raw: object) -> str | None:
    """A recorded path made safe to show: escape sequences and control, line-break and direction characters removed; None when nothing readable is left or it is not text."""
    if not isinstance(raw, str):
        return None
    text = _UNSAFE.sub("", _ANSI.sub("", raw[: MAX_ORIGIN * 2])).strip()[:MAX_ORIGIN]
    return text or None


def shown(raw: object, home: Path) -> tuple[str | None, str | None]:
    """(the path as ~/..., the name of its folder), or (None, None) when no path was recorded. Text only: the path is never looked at on disk."""
    text = clean(raw)
    if text is None or not (text.startswith("/") or re.match(r"[A-Za-z]:[\\/]", text)):
        return None, None
    home_text = str(home).rstrip("/")
    if home_text and (text == home_text or text.startswith(home_text + "/")):
        text = "~" + text[len(home_text) :]
    parts = [p for p in re.split(r"[\\/]", text) if p]
    folder = (
        parts[-2] if len(parts) >= 2 else ("/" if not text.startswith("~") else None)
    )
    return text, folder


def listing(store: Store, conv: object, home: Path) -> dict[str, object]:
    chat = check_id(conv)
    if not store.knows(chat):
        raise LookupError("That chat is not here.")
    rows: list[dict[str, object]] = []
    counted: dict[str, int] = {}
    for message, extra in attachments_of(store, chat):
        mid = str(message.get("id") or "")
        index = counted.get(mid, 0)
        counted[mid] = index + 1
        stamp = message.get("timestamp")
        origin, folder = shown(extra.get("origin"), home)
        rows.append(
            {
                "name": extra["name"],
                "type": extra["type"],
                "size": _size(extra),
                "when": stamp if isinstance(stamp, int) else 0,
                "messageId": mid,
                "index": index,
                "origin": origin,
                "folder": folder,
            }
        )
    rows.sort(key=lambda r: (-int(str(r["when"])), str(r["name"])))
    return {"files": rows, "total": len(rows)}


def get(store: Store, conv: str, home: Path) -> tuple[int, dict]:
    try:
        return 200, listing(store, conv, home)
    except BadChatId:
        return 400, {"error": "That is not a chat."}
    except LookupError as error:
        return 404, {"error": str(error)}


SAFE_IMAGES = frozenset(
    {"image/png", "image/jpeg", "image/gif", "image/webp", "image/avif"}
)
_DATA_URL = re.compile(r"data:([A-Za-z0-9.+/-]{1,100})(?:;[^,;]*)*;base64,", re.ASCII)
_MESSAGE_ID = re.compile(r"[A-Za-z0-9_-]{1,100}")


class NoSuchAttachment(LookupError):
    pass


def _decode(payload: str) -> bytes:
    # the size is judged before anything is decoded: a base64 text of n characters is about 3n/4 bytes
    if len(payload) * 3 // 4 > artifacts.MAX_SERVE + 3:
        raise NoSuchAttachment("That file is over 10 MB.")
    try:
        data = base64.b64decode(payload, validate=True)
    except (binascii.Error, ValueError) as error:
        raise NoSuchAttachment("That file cannot be read.") from error
    if len(data) > artifacts.MAX_SERVE:
        raise NoSuchAttachment("That file is over 10 MB.")
    return data


def content_of(extra: dict) -> tuple[bytes, str]:
    """The bytes an attachment holds and the content type to serve them with: text as UTF-8, a picture or any base64 file decoded. Only a picture type a browser draws safely keeps its own type."""
    name = str(extra["name"])
    kind = artifacts.content_type_of(name)
    if kind == "image/svg+xml":  # a picture that can hold script is shown as text
        kind = "text/plain; charset=utf-8"
    url, data, text = (
        extra.get("base64Url"),
        extra.get("base64Data"),
        extra.get("content"),
    )
    if isinstance(url, str):
        found = _DATA_URL.match(url)
        if found is None:
            raise NoSuchAttachment("That file cannot be read.")
        mime = found.group(1).lower()
        return _decode(url[found.end() :]), mime if mime in SAFE_IMAGES else kind
    if isinstance(data, str):
        return _decode(data), "application/pdf" if extra.get("type") == "PDF" else kind
    if isinstance(text, str):
        raw = text.encode()
        if len(raw) > artifacts.MAX_SERVE:
            raise NoSuchAttachment("That file is over 10 MB.")
        return raw, kind
    raise NoSuchAttachment("That file has no content.")


def read(store: Store, conv: object, message_id: str, index: str) -> tuple[bytes, str]:
    """One attachment of ONE chat, found by the message it is in and its place there (the same numbering `listing` gives). Anything that does not match is 'no such file'."""
    chat = check_id(conv)
    if not store.knows(chat):
        raise NoSuchAttachment("That chat is not here.")
    if (
        not _MESSAGE_ID.fullmatch(message_id)
        or not index.isascii()
        or not index.isdigit()
        or len(index) > 4
    ):
        raise NoSuchAttachment("That file is not in this chat.")
    seen = 0
    for message, extra in attachments_of(store, chat):
        if str(message.get("id") or "") != message_id:
            continue
        if seen == int(index):
            return content_of(extra)
        seen += 1
    raise NoSuchAttachment("That file is not in this chat.")


def open_file(
    store: Store,
    conv: str,
    message_id: str,
    index: str,
    serve: Callable[[bytes, str], None],
) -> tuple[int, dict[str, str]] | None:
    """GET /api/chats/<chat>/attachments/<messageId>/<index>: hands the bytes and type to `serve` (the route that serves a chat's own file) and returns None, or returns the error answer."""
    try:
        data, kind = read(store, conv, message_id, index)
    except BadChatId:
        return 400, {"error": "That is not a chat."}
    except NoSuchAttachment as error:
        return 404, {"error": str(error)}
    serve(data, kind)
    return None
