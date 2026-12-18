"""What a deleted chat leaves behind in the derived search files, removed in one place (C-445 S3).

The chat's messages are removed by the store (their word-index rows and their vectors go in the same transaction, db.py and fts.py). The notebook's word index, the episodes' word
index and every vector made from them were never removed before this: deleting a chat left its pages searchable in `notebook.sqlite` and `episodes.sqlite`.
"""

from __future__ import annotations

from collections.abc import Iterable

from .chatdirs import ChatDirs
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
