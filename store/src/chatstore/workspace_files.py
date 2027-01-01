"""The Files tab of a project (GET /api/workspaces/files): every file that belongs to the project's chats, read only.

    attached   a file the person attached to a message of one of the project's chats (name, kind, size, the chat and the message)
    made       a file the model made in one of those chats' work folders (files_page.py lists them; nothing is moved or made by looking)

A row is {kind, name, type, size, when, chatId, chatName, messageId}. Newest first; at most `limit` rows come back, with the `total` there are.
Only the chats of THIS project are read, so another project's files can never show. Attachments are read from the chat's own messages, never from a path.
"""

from __future__ import annotations

from . import browser_files
from .chatdirs import ChatDirs
from .db import Store
from .files_page import files as made_files
from .memory_files import BadRequest, NotFound

DEFAULT_LIMIT = 200
MAX_LIMIT = 500
SKIPPED = frozenset({"MCP_PROMPT", "MCP_RESOURCE", "SELECTION"})  # prompts and resources a connector gave the chat, and words picked in the side panel, are not files the person has


def parse_limit(raw: str) -> int:
    if raw == "":
        return DEFAULT_LIMIT
    if not raw.isascii() or not raw.isdigit() or int(raw) < 1:
        raise ValueError("limit is a number from 1 up")
    return min(int(raw), MAX_LIMIT)


def _size(extra: dict) -> int:
    size = extra.get("size")
    if isinstance(size, int) and not isinstance(size, bool) and size >= 0:
        return size
    data, text = extra.get("base64Data"), extra.get("content")
    if isinstance(data, str):
        return len(data) * 3 // 4 - data[-2:].count("=")
    return len(text.encode()) if isinstance(text, str) else 0


def attachments_of(store: Store, conv: str) -> list[tuple[dict, dict]]:
    """Every file attached to a message of ONE chat, as (message, extra) pairs in message order: a connector's prompts and resources and picked words are left out."""
    found: list[tuple[dict, dict]] = []
    for message in store.query("messages", "convId", "eq", conv):
        extras = message.get("extra")
        for extra in extras if isinstance(extras, list) else []:
            name = extra.get("name") if isinstance(extra, dict) else None
            kind = extra.get("type") if isinstance(extra, dict) else None
            if isinstance(extra, dict) and isinstance(name, str) and name and isinstance(kind, str) and kind not in SKIPPED:
                found.append((message, extra))
    return found


def _attached(store: Store, chat: dict) -> list[dict[str, object]]:
    rows: list[dict[str, object]] = []
    for message, extra in attachments_of(store, chat["id"]):
        stamp = message.get("timestamp")
        rows.append({"kind": "attached", "name": extra["name"], "type": extra["type"], "size": _size(extra), "when": stamp if isinstance(stamp, int) else 0,
                     "chatId": chat["id"], "chatName": str(chat.get("name") or ""), "messageId": str(message.get("id") or "")})
    return rows


def _made(dirs: ChatDirs, chat: dict) -> list[dict[str, object]]:
    try:
        found = made_files(dirs, chat["id"])["files"]
    except (BadRequest, NotFound, OSError):
        return []
    rows: list[dict[str, object]] = []
    sources: dict[str, dict[str, dict[str, object]]] = {}  # a downloads folder's "from" rows, read once per folder
    for item in found if isinstance(found, list) else []:
        if isinstance(item, dict) and item.get("present"):
            row: dict[str, object] = {"kind": "made", "name": str(item["path"]), "type": "FILE", "size": int(item.get("size") or 0), "when": int(item.get("modified") or 0),
                                      "chatId": chat["id"], "chatName": str(chat.get("name") or ""), "messageId": ""}
            row.update(_download_facts(dirs, chat["id"], str(item["path"]), sources))
            rows.append(row)
    return rows


def _download_facts(dirs: ChatDirs, conv: str, path: str, cache: dict[str, dict[str, dict[str, object]]]) -> dict[str, object]:
    """For a file the app browser downloaded (a direct child of a `downloads/` folder with a source row): where it came from and whether it was left unopened."""
    parts = path.split("/")
    if len(parts) < 2 or parts[-2] != "downloads":
        return {}
    folder = parts[:-1]
    key = "/".join(folder)
    if key not in cache:
        try:
            cache[key] = browser_files.sources_of(dirs.chat(conv).joinpath(*folder))
        except (OSError, ValueError):
            cache[key] = {}
    found = cache[key].get(parts[-1])
    if found is None:
        return {}
    return {"host": str(found["host"]), "notOpened": found.get("notOpened") is True}


def project_files(store: Store, dirs: ChatDirs, chats: list[dict], limit: int) -> dict[str, object]:
    rows: list[dict[str, object]] = []
    for chat in chats:
        rows += _attached(store, chat) + _made(dirs, chat)
    rows.sort(key=lambda r: (-int(str(r["when"])), str(r["name"])))
    return {"files": rows[:limit], "total": len(rows), "more": len(rows) > limit}
