"""A long chat, read a page at a time along its CURRENT branch (C-106).

A chat is a tree: each message names its parent and its children, and the chat's `currNode` is the leaf of the branch on screen.
The visible chat is the path from the root to that leaf. A page is the next stretch of that path going UP from the leaf, read one
message at a time by primary key: the other branches and the older stretch are never read. The cursor is the id of the next older
message on the path, so a message added at the leaf, or a sibling added elsewhere, never moves it.
"""

from __future__ import annotations

from .db import Store
from .pager import BadCursor, clamp_limit, decode_cursor, encode_cursor

PAGE = 50
MAX_PATH_PAGE = 200
SYSTEM_ROLE = "system"
ROOT_TYPE = "root"


class PathError(Exception):
    """The request cannot be answered: `status` is the HTTP code (400 a bad request, 404 no such chat)."""

    def __init__(self, status: int, message: str) -> None:
        super().__init__(message)
        self.status = status


class _Reader:
    """Reads messages of one chat by id and counts the rows it read (a test asserts the count, not the time)."""

    def __init__(self, store: Store, conv: str) -> None:
        self._store = store
        self._conv = conv
        self.rows = 1  # the conversation itself

    def get(self, ident: str) -> dict | None:
        self.rows += 1
        found = self._store.get_many("messages", [ident])[0]
        return found if found is not None and found.get("convId") == self._conv else None


def _order(items: list[dict]) -> list[dict]:
    """The order the chat shows: system messages first, then by time. The sort is stable, so parallel tool results keep their order."""
    return sorted(items, key=lambda m: (0, 0) if m.get("role") == SYSTEM_ROLE else (1, m.get("timestamp", 0)))


def _leaf_of(reader: _Reader, ident: str) -> str:
    """The end of the branch that starts at `ident`: follow the last child (the newest) until a message has none."""
    node = reader.get(ident)
    seen = {ident}
    while node is not None and node.get("children"):
        nxt = node["children"][-1]
        if nxt in seen:
            break
        seen.add(nxt)
        following = reader.get(nxt)
        if following is None:
            break
        node = following
    return node["id"] if node is not None else ident


def _start(store: Store, reader: _Reader, conv: dict, cursor: str | None) -> str | None:
    if cursor:
        try:
            key = decode_cursor(cursor)
        except BadCursor as error:
            raise PathError(400, str(error)) from error
        if len(key) != 1 or not isinstance(key[0], str) or reader.get(key[0]) is None:
            raise PathError(400, "that page marker is not for this chat; open the chat again")
        return key[0]
    leaf = conv.get("currNode")
    if isinstance(leaf, str) and reader.get(leaf) is not None:
        return leaf
    return store.newest_message_id(conv["id"])  # no usable current node: the newest message, like the whole-chat read always did


def _siblings(reader: _Reader, path: list[dict], parents: dict[str, dict]) -> dict[str, dict]:
    info: dict[str, dict] = {}
    for message in path:
        parent = parents.get(message["id"])
        children = parent.get("children", []) if parent else []
        if len(children) > 1 and message["id"] in children:
            info[message["id"]] = {
                "siblingIds": [_leaf_of(reader, child) for child in children],
                "currentIndex": children.index(message["id"]),
                "total": len(children),
            }
    return info


def _system(store: Store, reader: _Reader, conv: str, items: list[dict]) -> dict | None:
    """The chat's system prompt (a child of the root marker). It sits at the very top of the path, so the first page may not hold it."""
    for item in items:
        if item.get("role") == SYSTEM_ROLE:
            return item
    root_id = store.root_message_id(conv)
    root = reader.get(root_id) if root_id else None
    for child in (root or {}).get("children", []):
        found = reader.get(child)
        if found is not None and found.get("role") == SYSTEM_ROLE and found.get("type") != ROOT_TYPE:
            return found
    return None


def path_page(store: Store, conv_id: str, limit: object = None, cursor: str | None = None, through: str | None = None) -> dict:
    """The next page of the chat's current path: `items` oldest first, and `nextCursor` for the stretch above them.

    `through`: keep reading older until that message is in the answer (a search jump). `rowsRead` (rows fetched by id) is for the
    tests; the HTTP route leaves it out."""
    try:
        size = clamp_limit(limit, PAGE, MAX_PATH_PAGE)
    except ValueError as error:
        raise PathError(400, str(error)) from error
    conv = store.get_many("conversations", [conv_id])[0]
    if conv is None:
        raise PathError(404, "that chat is not here")
    reader = _Reader(store, conv_id)
    current = _start(store, reader, conv, cursor)
    path: list[dict] = []  # newest first while walking
    parents: dict[str, dict] = {}
    older: dict | None = None
    found_through = through is None
    node = reader.get(current) if current else None
    while node is not None:
        if node.get("type") != ROOT_TYPE:
            # the system prompt sits at the very top and always travels with the oldest page: it never makes a page of its own
            if len(path) >= size and found_through and node.get("role") != SYSTEM_ROLE:
                older = node
                break
            path.append(node)
            found_through = found_through or node["id"] == through
        parent_id = node.get("parent")
        parent = reader.get(parent_id) if isinstance(parent_id, str) else None
        if parent is not None:
            parents[node["id"]] = parent
        node = parent
    if not found_through:
        raise PathError(400, "that message is not on the chat's current branch")
    path.reverse()
    items = _order(path)
    return {
        "items": items,
        "nextCursor": encode_cursor([older["id"]]) if older else None,
        "hasMore": older is not None,
        "leaf": current,
        "siblings": _siblings(reader, path, parents),
        "system": None if cursor else _system(store, reader, conv_id, items),
        "rowsRead": reader.rows,
    }


def route_get(store: Store, conv_id: str, query: dict[str, list[str]]) -> tuple[int, dict]:
    """GET /api/conversations/<id>/messages?limit=&cursor=&through=  ->  (status, body)."""
    try:
        page = path_page(store, conv_id, query.get("limit", [None])[0], query.get("cursor", [None])[0], query.get("through", [None])[0])
    except PathError as error:
        return error.status, {"error": str(error)}
    page.pop("rowsRead")
    return 200, page
