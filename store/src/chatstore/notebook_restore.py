"""Keeps a chat's notebook log whole by rebuilding it from the messages in `chats.db` (docs/plans/workspaces.md D11).

The page sends only the latest 200 messages after each answer (`notebook.sync` writes what it does not have yet), so a log that was deleted, lost with a folder, or
never written for the older part of a long chat stays short forever. The messages themselves are in `chats.db`, which the model never reads. When the log has fewer
entries than the chat has messages there, `restore` rebuilds it: ALL the chat's messages, in time order, through `Notebook.sync` only (so the private-chat and
private-tool rules apply exactly as they do for a live sync; nothing is written to the log any other way).

Only the CURRENT path of the chat is rebuilt (the messages from `currNode` back through `parent`): the page syncs only that path, so a reply the person threw away with Regenerate
or Edit never enters the notebook. A chat with no usable `currNode` falls back to every message.

A log that exists but is short is set aside first, whole, as `log.before-rebuild-<tag>.jsonl` (the log is append-only and never rewritten, and the order of a rebuilt log
must be the order of the messages, which appending the missing old ones after the new ones would break), and so are its page summaries (`pages/NNNN.summary.before-rebuild-<tag>.txt`:
the rebuild renumbers the pages, so an old summary would sit under the wrong page). The tag is unique, so a second set-aside never overwrites a first. Nothing is deleted.
The check, the set-aside and the whole rebuild run under ONE lock per chat, so two requests for the same chat (the server is threaded) never interleave.
"""

from __future__ import annotations

import threading
import time
import uuid

from . import sourcelog
from .db import Store
from .notebook import Notebook
from .notebook_rebuild import rebuild

KEPT_ROLES = ("user", "assistant", "tool")  # what the page sends (utils/notebook-tool.ts); the root `system` row is never a notebook entry


_LOCKS: dict[str, threading.Lock] = {}
_LOCKS_GUARD = threading.Lock()


def _chat_lock(conv: str) -> threading.Lock:
    with _LOCKS_GUARD:
        return _LOCKS.setdefault(conv, threading.Lock())


def _active_ids(store: Store, conv: str, rows: list[dict]) -> set[str] | None:
    """The ids of the messages on the chat's current path (`currNode` back through `parent`), or None when the chat has no record or no usable `currNode` (then every message counts)."""
    record = store.get_many("conversations", [conv])[0]
    node = record.get("currNode") if record else None
    parents = {r["id"]: r.get("parent") for r in rows if isinstance(r.get("id"), str)}
    if not isinstance(node, str) or node not in parents:
        return None
    path: set[str] = set()
    while isinstance(node, str) and node in parents and node not in path:
        path.add(node)
        node = parents[node]
    return path


def stored_messages(store: Store, conv: str) -> list[dict]:
    """The chat's CURRENT-PATH messages from `chats.db` as the notebook takes them (the same fields the page sends, utils/notebook-tool.ts), oldest first, roles the notebook keeps only."""
    rows = store.query("messages", "convId", "eq", conv, sort="timestamp")
    active = _active_ids(store, conv, rows)
    found: list[dict] = []
    for row in rows:
        if row.get("role") not in KEPT_ROLES or not isinstance(row.get("id"), str) or (active is not None and row["id"] not in active):
            continue
        reasoning = row.get("reasoningContent") or row.get("thinking")
        found.append({"id": row["id"], "role": row["role"], "content": row.get("content") or "", "reasoning": reasoning if isinstance(reasoning, str) else None,
                      "synthetic": True if row.get("isSynthetic") is True else None, "timestamp": row.get("timestamp"),
                      "toolCallId": row.get("toolCallId"), "toolCalls": row.get("toolCalls")})
    return found


def _set_aside(nb: Notebook, conv: str) -> str:
    """Move the short log and the page summaries out of the way under one new tag; -> the tag."""
    tag = f"{time.strftime('%Y%m%dT%H%M%S')}-{uuid.uuid4().hex[:6]}"
    folder = nb.dirs.notebook(conv)
    with nb.lock:
        log = folder / "log.jsonl"
        if log.exists():
            log.rename(folder / f"log.before-rebuild-{tag}.jsonl")
        (folder / "written.json").unlink(missing_ok=True)  # the list of written ids belongs to the old log: a sync that comes next must not skip ids the new log does not hold
        for summary in sorted((folder / "pages").glob("????.summary.txt")) if (folder / "pages").is_dir() else []:
            summary.rename(summary.with_name(f"{summary.stem}.before-rebuild-{tag}.txt"))
    return tag


def synced(nb: Notebook, conv: str, messages: object) -> dict:
    """A live sync (the page's), under the chat's lock: while a rebuild runs it waits, so its messages are written AFTER the rebuilt older ones and the log keeps its order."""
    with _chat_lock(conv):
        return nb.sync(conv, messages)


def _check(nb: Notebook, store: Store, conv: str) -> tuple[list[dict], dict[str, int | bool] | None]:
    """-> (the current-path messages, the answer when the log already holds every one of them, else None). Log ids that are not on the path count for nothing."""
    messages = stored_messages(store, conv)
    on_path = {m["id"] for m in messages}
    logged = nb.logged_ids(conv)  # a bad chat id is refused here (NotebookError)
    if on_path <= logged:
        return messages, {"rebuilt": False, "expected": len(messages), "written": len(on_path & logged)}
    return messages, None


def restore(nb: Notebook, store: Store, conv: str) -> dict[str, int | bool]:
    """Rebuild the log unless it holds every message on the chat's current path. -> {rebuilt, expected, written}. A log that is whole is not touched."""
    _, whole = _check(nb, store, conv)
    if whole is not None:
        return whole
    with _chat_lock(conv):
        messages, whole = _check(nb, store, conv)  # again, now alone: another request may have rebuilt it while this one waited
        if whole is not None:
            return whole
        have = len(nb.logged_ids(conv))
        tag = _set_aside(nb, conv)
        result = rebuild(nb, conv, messages)
        sourcelog.write("notebook", "restore.rebuilt", conv=conv, expected=result["expected"], written=result["written"], before=have, aside=tag)
    return {"rebuilt": True, "expected": result["expected"], "written": result["written"]}
