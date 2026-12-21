"""The files dropped or attached in ONE chat (GET /api/chats/<chat>/attachments): name, type, size, and where each came from when the desktop app recorded it.

A row is {name, type, size, when, messageId, index, origin, folder}. `origin` is the place the person took the file from, shown as ~/... (or the plain path outside the home folder),
and `folder` is the name of the folder it was in; both are null when no path was recorded (a browser gives the page no path, and a file attached before this was kept has none).
The path is DISPLAY ONLY: it is cleaned of anything that could draw on the screen, nothing here opens it, and the page never sends it to the model.
The page token is needed (server.py checks it), and the read channel is refused there because that route is not in its list (read_channel.py).
"""

from __future__ import annotations

import re
from pathlib import Path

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
