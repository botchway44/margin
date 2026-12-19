"""Slice S3, forget: deleting a chat removes what the derived search files kept of it, and every vector (C-445).

The first test is the OLD LEAK: before this slice, deleting a chat left its pages searchable in notebook.sqlite and its episodes in episodes.sqlite.
It does not use any new API, so it also runs (and fails) on the code before the slice.
"""

from __future__ import annotations

import json
import sqlite3
import threading
import urllib.request
from pathlib import Path

from hybrid_fakes import LOCAL

from chatstore.chatdirs import ChatDirs
from chatstore.db import Store
from chatstore.episodes import save_episode, search_episodes
from chatstore.notebook import Notebook
from chatstore.server import make_server


def post(server, path: str, body: dict) -> int:
    request = urllib.request.Request(f"http://127.0.0.1:{server.server_port}{path}", data=json.dumps(body).encode(), headers={"content-type": "application/json"})
    with LOCAL.open(request) as response:
        return response.status


def seeded(tmp_path: Path):
    store = Store(str(tmp_path / "chats.db"))
    dirs = ChatDirs.at(tmp_path / "data")
    notebook = Notebook(dirs)
    for conv in ("gone", "kept"):
        store.put("messages", [{"id": f"{conv}-1", "convId": conv, "role": "user", "type": "text", "content": f"zebra words in {conv}", "timestamp": 1, "parent": None}])
        store.put("conversations", [{"id": conv, "name": conv, "lastModified": 1}])
        notebook.sync(conv, [{"id": f"{conv}-1", "role": "user", "content": f"zebra words in {conv}", "timestamp": 1}])
        save_episode(dirs, conv, 1, [{"role": "user", "content": f"zebra episode of {conv}"}], "a summary of zebras")
    assert {r["conv"] for r in search_episodes(dirs, None, "zebra", known=lambda _conv: True)} == {"gone", "kept"}
    return store, dirs, notebook


def test_deleting_a_chat_removes_its_notebook_and_episode_search_rows(tmp_path: Path) -> None:
    store, dirs, notebook = seeded(tmp_path)
    server = make_server(store, 0, notebook=notebook, chat_dirs=dirs)
    threading.Thread(target=server.serve_forever, daemon=True).start()
    try:
        assert post(server, "/api/conversations/delete", {"ids": ["gone"]}) == 200
        assert post(server, "/api/messages/delete", {"ids": ["gone-1"]}) == 200
    finally:
        server.shutdown()
    assert [r["conv"] for r in notebook.index_file.search("zebra", None, 10)] == ["kept"]  # the leak: "gone" stayed searchable
    assert notebook.index_file.stamp("gone") is None
    episodes = sqlite3.connect(dirs.index / "episodes.sqlite")  # read the file itself: a search would index the episode files again (they stay on disk with the chat's folder)
    assert {r[0] for r in episodes.execute("SELECT conv FROM part_rows")} == {"kept"} and {r[0] for r in episodes.execute("SELECT conv FROM stamps")} == {"kept"}


def test_delete_where_forgets_the_chats_it_removed(tmp_path: Path) -> None:
    store, dirs, notebook = seeded(tmp_path)
    server = make_server(store, 0, notebook=notebook, chat_dirs=dirs)
    threading.Thread(target=server.serve_forever, daemon=True).start()
    try:
        assert post(server, "/api/conversations/delete-where", {"field": "id", "op": "eq", "value": "gone"}) == 200
    finally:
        server.shutdown()
    assert [r["conv"] for r in notebook.index_file.search("zebra", None, 10)] == ["kept"]


def test_deleting_a_chat_also_removes_its_message_and_page_vectors(tmp_path: Path) -> None:
    from hybrid_index_fakes import HashEmbedder, Prefs

    from chatstore.hybrid_indexer import HybridIndexer
    from chatstore.hybrid_stamp import IndexStamp

    store, dirs, notebook = seeded(tmp_path)
    indexer = HybridIndexer(store, notebook.index_file, Prefs({}).snapshot, lambda: None, IndexStamp("m", "s"), idle=lambda: True, env={})
    from hybrid_index_fakes import Clock

    from chatstore.hybrid_worker import IndexWorker

    worker = IndexWorker(indexer.sources, HashEmbedder(), indexer.is_private, lambda: True, clock=Clock())
    while worker.step():
        pass
    assert indexer.status()["embedded_messages"] == 2 and indexer.status()["embedded_pages"] == 2
    server = make_server(store, 0, notebook=notebook, chat_dirs=dirs, indexer=indexer)
    threading.Thread(target=server.serve_forever, daemon=True).start()
    try:
        post(server, "/api/conversations/delete", {"ids": ["gone"]})  # the chat only: its messages stay behind, as when a client deletes in two calls
    finally:
        server.shutdown()
    assert {r[0] for r in store._db.execute("SELECT DISTINCT conv FROM msg_vecs")} == {"kept"}
    db = sqlite3.connect(notebook.index_file.path)
    assert {r[0] for r in db.execute("SELECT DISTINCT conv FROM part_vecs")} == {"kept"}
    assert db.execute("SELECT COUNT(*) FROM part_todo").fetchone()[0] == 0


def test_forgetting_a_chat_that_was_never_indexed_is_harmless(tmp_path: Path) -> None:
    store = Store(str(tmp_path / "c.db"))
    dirs = ChatDirs.at(tmp_path / "d")
    server = make_server(store, 0, notebook=Notebook(dirs), chat_dirs=dirs)
    threading.Thread(target=server.serve_forever, daemon=True).start()
    try:
        assert post(server, "/api/conversations/delete", {"ids": ["nobody"]}) == 200
    finally:
        server.shutdown()
    assert not (dirs.index / "episodes.sqlite").exists()  # forgetting does not create the file


def test_n3_delete_where_hands_back_the_ids_it_deleted_in_the_same_statement(tmp_path: Path) -> None:
    store = Store(str(tmp_path / "c.db"))
    store.put("conversations", [{"id": "a", "name": "x", "lastModified": 1}, {"id": "b", "name": "x", "lastModified": 1}, {"id": "c", "name": "y", "lastModified": 1}])
    assert sorted(store.delete_where_ids("conversations", "name", "eq", "x")) == ["a", "b"]
    assert [d["id"] for d in store.query("conversations", "name", "eq", "x")] == [] and store.delete_where("conversations", "name", "eq", "x") == 0
