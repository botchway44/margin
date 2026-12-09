"""Import chats exported from the llama.cpp UI (a .zip of .jsonl files, or a single .jsonl).

Each .jsonl holds one conversation: a "session" line (the conversation) followed by one "message"
line per message. This mirrors the UI's own importer (conversation-transfer.service.ts).
Conversations that already exist are skipped, never overwritten.
"""

from __future__ import annotations

import json
import zipfile
from dataclasses import dataclass
from pathlib import Path

from .db import Store


@dataclass(frozen=True)
class ImportResult:
    imported: int
    skipped: int
    messages: int


def parse_jsonl(text: str) -> list[tuple[dict, list[dict], dict | None]]:
    """-> [(conversation, messages, group)]"""
    sessions: list[tuple[dict, list[dict], dict | None]] = []
    for line in text.splitlines():
        if not line.strip():
            continue
        record = json.loads(line)
        if record.get("type") == "session":
            group = record.pop("group", None)
            record.pop("type", None)
            record.pop("harness", None)
            sessions.append((record, [], group))
        elif record.get("type") == "message":
            if not sessions:
                raise ValueError("message record before any session record")
            message = record["message"]
            tool_calls = message.get("toolCalls")
            if tool_calls is not None and not isinstance(tool_calls, str):
                message["toolCalls"] = json.dumps(tool_calls)  # the UI stores it as text
            sessions[-1][1].append(message)
        # unknown record types are ignored, for forward compatibility
    return sessions


def read_sessions(path: Path) -> list[tuple[dict, list[dict], dict | None]]:
    if path.suffix == ".zip":
        sessions = []
        with zipfile.ZipFile(path) as archive:
            for name in archive.namelist():
                if name.endswith(".jsonl"):
                    sessions += parse_jsonl(archive.read(name).decode("utf-8"))
        return sessions
    return parse_jsonl(path.read_text(encoding="utf-8"))


def import_file(store: Store, path: Path) -> ImportResult:
    imported = skipped = messages = 0
    for conversation, rows, group in read_sessions(path):
        if store.get_many("conversations", [conversation["id"]])[0] is not None:
            skipped += 1
            continue
        if group:
            store.put("groups", [group])
        store.put("messages", rows)
        conversation.pop("workspaceId", None)  # an export from another store names a workspace this one does not have: the chat gets its own
        store.put("conversations", [conversation])  # last, so a half-finished import is not listed
        imported += 1
        messages += len(rows)
    return ImportResult(imported, skipped, messages)
