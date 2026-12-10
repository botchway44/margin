"""Keeps a chat's notebook log whole by rebuilding it from the messages in `chats.db` (docs/plans/workspaces.md D11).

The page sends only the latest 200 messages after each answer (`notebook.sync` writes what it does not have yet), so a log that was deleted, lost with a folder, or
never written for the older part of a long chat stays short forever. The messages themselves are in `chats.db`, which the model never reads. When the log has fewer
entries than the chat has messages there, `restore` rebuilds it: ALL the chat's messages, in time order, through `Notebook.sync` only (so the private-chat and
private-tool rules apply exactly as they do for a live sync; nothing is written to the log any other way).

A log that exists but is short is set aside first, whole, as `log.before-rebuild-<time>.jsonl` (the log is append-only and never rewritten, and the order of a rebuilt log
must be the order of the messages, which appending the missing old ones after the new ones would break). Nothing is deleted.
"""

from __future__ import annotations

import time

from .db import Store
from .notebook import Notebook
from .notebook_rebuild import rebuild

KEPT_ROLES = ("user", "assistant", "tool")  # what the page sends (utils/notebook-tool.ts); the root `system` row is never a notebook entry


def stored_messages(store: Store, conv: str) -> list[dict]:
    """The chat's messages from `chats.db` as the notebook takes them (the same fields the page sends, utils/notebook-tool.ts), oldest first, roles the notebook keeps only."""
    rows = store.query("messages", "convId", "eq", conv, sort="timestamp")
    found: list[dict] = []
    for row in rows:
        if row.get("role") not in KEPT_ROLES or not isinstance(row.get("id"), str):
            continue
        reasoning = row.get("reasoningContent") or row.get("thinking")
        found.append({"id": row["id"], "role": row["role"], "content": row.get("content") or "", "reasoning": reasoning if isinstance(reasoning, str) else None,
                      "synthetic": True if row.get("isSynthetic") is True else None, "timestamp": row.get("timestamp"),
                      "toolCallId": row.get("toolCallId"), "toolCalls": row.get("toolCalls")})
    return found


def restore(nb: Notebook, store: Store, conv: str) -> dict[str, int | bool]:
    """Rebuild the log when it has fewer entries than the chat has messages. -> {rebuilt, expected, written}. A log that is whole is not touched."""
    have = len(nb.logged_ids(conv))  # a bad chat id is refused here (NotebookError)
    expected = store.count_messages(conv, KEPT_ROLES)
    if have >= expected:
        return {"rebuilt": False, "expected": expected, "written": have}
    messages = stored_messages(store, conv)
    with nb.lock:
        folder = nb.dirs.notebook(conv)
        log = folder / "log.jsonl"
        if log.exists():
            log.rename(folder / f"log.before-rebuild-{time.strftime('%Y%m%dT%H%M%S')}.jsonl")
    result = rebuild(nb, conv, messages)
    return {"rebuilt": True, "expected": result["expected"], "written": result["written"]}
