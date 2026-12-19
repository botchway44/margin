"""The Settings side of hybrid search (C-445 S5, plan 2.4 and 2.7): is the model file there, and the "Remove the meaning index" route.

Remove deletes every vector, the queue and the stamp (`HybridIndexer.remove_index`). It keeps the model file and `EMBEDDING_FILE` (plan 2.7 names only the vectors, and a person who removes the index and
turns it on again should not download 37 MB twice). Word search, chats and notebook pages are untouched. It is refused while hybrid search is on (the worker would make them again) and while a
download runs. The reply holds a word and nothing else, never any text.
"""

from __future__ import annotations

import json
from collections.abc import Callable
from pathlib import Path

from . import model_catalog, model_env
from .hybrid_indexer import HybridIndexer

MAX_BODY = 1024
ON_WORDS = "Turn off search by meaning first."
BUSY_WORDS = "A download is running. Try again when it is done."


def model_file_check(server_env: Path, folder: Path) -> Callable[[], bool]:
    """True when the meaning-search model is on disk now: the file `EMBEDDING_FILE` names, else the catalog's own file name, inside models-embedding/."""

    def present() -> bool:
        named = model_env.read_keys(server_env, ("EMBEDDING_FILE",)).get("EMBEDDING_FILE")
        row = model_catalog.entry("embedding")
        names = [n for n in (named, row.file if row is not None else None) if n]
        return any((folder / n).is_file() for n in names)

    return present


def remove(indexer: HybridIndexer | None, downloading: Callable[[], bool], raw: bytes) -> tuple[int, dict[str, object]]:
    try:
        body = json.loads(raw or b"{}")
    except ValueError:
        return 400, {"error": "The request was not JSON."}
    if not isinstance(body, dict):
        return 400, {"error": "The request was not an object."}
    if indexer is None:
        return 200, {"removed": True}
    if downloading():
        return 409, {"error": BUSY_WORDS}
    if not indexer.remove_index():
        return 409, {"error": ON_WORDS}
    return 200, {"removed": True}
