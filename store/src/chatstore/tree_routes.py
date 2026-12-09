"""GET /api/memory/tree?conv=, GET /api/memory/node?conv=&id=, POST /api/memory/backfill {conv}, and what `POST /api/episodes` adds (memory_tree.py).

The pages are plain files the model reads with its own file tools; these routes are for the app and for the one-time catch-up (the Memory page reads memory_page_routes.py, which shows a part with its name and exact words) of a
chat whose compactions were saved before the tree existed.
"""

from __future__ import annotations

from urllib.parse import parse_qs

from .chatdirs import BadChatId, ChatDirs
from .memory_tree import NotFound, ensure, read_page, read_tree
from .tree_upgrade import Upgrader


def _conv(query: dict[str, list[str]]) -> str | None:
    return query.get("conv", [None])[0]


def tree_get(dirs: ChatDirs | None, query_string: str, upgrader: Upgrader | None) -> tuple[int, dict]:
    if dirs is None:
        return 404, {"error": "the tree is not enabled"}
    try:
        tree = read_tree(dirs, _conv(parse_qs(query_string)) or "")
    except BadChatId:
        return 400, {"error": "bad conversation id"}
    return 200, {**tree, "working": bool(upgrader and upgrader.running(_conv(parse_qs(query_string)) or ""))}


def node_get(dirs: ChatDirs | None, query_string: str) -> tuple[int, dict]:
    if dirs is None:
        return 404, {"error": "the tree is not enabled"}
    query = parse_qs(query_string)
    ident = query.get("id", [""])[0]
    try:
        return 200, {"id": ident, "text": read_page(dirs, _conv(query) or "", ident)}
    except BadChatId:
        return 400, {"error": "bad conversation id"}
    except NotFound:
        return 404, {"error": "there is no such note in this chat"}


def backfill(dirs: ChatDirs | None, upgrader: Upgrader | None, body: dict) -> tuple[int, dict]:
    """Make a node for every compaction that has none (no model needed), then ask the model pass to improve the code-made ones."""
    if dirs is None:
        return 404, {"error": "the tree is not enabled"}
    conv = body.get("conv")
    try:
        tree = ensure(dirs, conv if isinstance(conv, str) else "")
    except BadChatId:
        return 400, {"error": "bad conversation id"}
    started = upgrader.submit(conv) if upgrader is not None and isinstance(conv, str) else False
    return 200, {"nodes": len(tree["nodes"]), "groups": len(tree["groups"]), "started": started}
