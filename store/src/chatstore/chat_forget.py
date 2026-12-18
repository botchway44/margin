"""What a deleted chat leaves behind in the derived search files, removed in one place (C-445 S3).

The chat's messages are removed by the store (their word-index rows and their vectors go in the same transaction, db.py and fts.py). The notebook's word index, the episodes' word
index and every vector made from them were never removed before this: deleting a chat left its pages searchable in `notebook.sqlite` and `episodes.sqlite`.
"""

from __future__ import annotations

from collections.abc import Iterable

from .chatdirs import ChatDirs
from .db import Store
from .episodes import forget_episodes
from .hybrid_indexer import HybridIndexer
from .notebook import Notebook


def forget_chats(convs: Iterable[str], notebook: Notebook | None, dirs: ChatDirs | None, indexer: HybridIndexer | None) -> None:
    for conv in convs:
        if notebook is not None:
            notebook.index_file.forget(conv)  # pages, their rows, their stamp and their vectors
        if dirs is not None:
            forget_episodes(dirs, conv)
        if indexer is not None:
            indexer.forget_conv(conv)  # the message vectors and queue rows (also when the messages stayed behind)


def delete_and_forget(store: Store, table: str, ids: list[str], notebook: Notebook | None, dirs: ChatDirs | None, indexer: HybridIndexer | None) -> None:
    """`Store.delete`, then (for chats) the derived search files."""
    store.delete(table, ids)
    if table == "conversations":
        forget_chats([c for c in ids if isinstance(c, str)], notebook, dirs, indexer)


def delete_where_and_forget(store: Store, table: str, field: str, op: str, value: object, notebook: Notebook | None, dirs: ChatDirs | None, indexer: HybridIndexer | None) -> int:
    """`Store.delete_where`, then forget exactly the chats that statement deleted. Returns how many rows went."""
    ids = store.delete_where_ids(table, field, op, value)
    if table == "conversations":
        forget_chats(ids, notebook, dirs, indexer)
    return len(ids)
