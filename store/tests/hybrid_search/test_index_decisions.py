"""Owner decisions for slice S3 (C-445, batch 2): ignore deleted chats, cut pages at 60,000 characters, damaged settings at start."""

from __future__ import annotations

import sqlite3
from pathlib import Path

from chatstore.chatdirs import ChatDirs
from chatstore.db import Store
from chatstore.episodes import save_episode, search_episodes
from chatstore.notebook import Notebook


def rows(path: Path, sql: str) -> list[tuple]:
    db = sqlite3.connect(path)
    try:
        return db.execute(sql).fetchall()
    finally:
        db.close()


def seeded(tmp_path: Path):
    store = Store(str(tmp_path / "chats.db"))
    dirs = ChatDirs.at(tmp_path / "data")
    for conv in ("gone", "kept"):
        store.put("conversations", [{"id": conv, "name": conv, "lastModified": 1}])
    nb = Notebook(dirs, known=store.knows)
    for conv in ("gone", "kept"):
        nb.sync(conv, [{"id": f"{conv}-1", "role": "user", "content": f"zebra words in {conv}", "timestamp": 1}])
        save_episode(dirs, conv, 1, [{"role": "user", "content": f"zebra episode of {conv}"}], "a summary of zebras")
    return store, dirs, nb


def test_d1a_an_all_chats_episode_search_does_not_bring_back_a_deleted_chat(tmp_path: Path) -> None:
    store, dirs, _ = seeded(tmp_path)
    assert {r["conv"] for r in search_episodes(dirs, None, "zebra", known=store.knows)} == {"gone", "kept"}
    store.delete("conversations", ["gone"])  # the files stay on disk
    from chatstore.chat_forget import forget_chats

    forget_chats(["gone"], None, dirs, None)
    assert {r["conv"] for r in search_episodes(dirs, None, "zebra", known=store.knows)} == {"kept"}
    assert rows(dirs.index / "episodes.sqlite", "SELECT DISTINCT conv FROM part_rows") == [("kept",)]
    assert list((dirs.episodes_where_it_is("gone")).glob("episode-*.md"))  # nothing on disk was deleted


def test_d1b_reading_a_deleted_chat_does_not_rebuild_or_queue_its_pages(tmp_path: Path) -> None:
    store, _dirs, nb = seeded(tmp_path)
    store.delete("conversations", ["gone"])
    nb.index_file.forget("gone")
    nb.search("gone", "zebra")  # a read of a deleted chat id
    path = nb.index_file.path
    assert rows(path, "SELECT COUNT(*) FROM part_todo") == [(1,)]  # only "kept"'s page from the sync
    assert rows(path, "SELECT COUNT(*) FROM parts WHERE conv='gone'") == [(0,)]
    assert rows(path, "SELECT COUNT(*) FROM stamps WHERE conv='gone'") == [(0,)]


def test_d1c_a_chat_that_exists_is_still_rebuilt(tmp_path: Path) -> None:
    _, _, nb = seeded(tmp_path)
    nb.index_file.forget("kept")
    assert [r["page"] for r in nb.search("kept", "zebra")] == [1]
    assert rows(nb.index_file.path, "SELECT COUNT(*) FROM parts WHERE conv='kept'") == [(1,)]
    assert rows(nb.index_file.path, "SELECT COUNT(*) FROM part_todo t JOIN part_rows r ON r.rid=t.rid WHERE r.conv='kept'") == [(1,)]


def test_d3_a_page_is_cut_at_60000_characters_for_the_meaning_index_only(tmp_path: Path) -> None:
    nb = Notebook(ChatDirs.at(tmp_path / "data"))
    big = "ab " * 33_347 + "x"  # 100,042 characters; with the person's line below the page text is 100,043+ characters
    assert len(big) == 100_042
    nb.sync("c1", [{"id": "u", "role": "user", "content": "q", "timestamp": 1}, {"id": "a", "role": "assistant", "content": big, "timestamp": 2}])
    (text,) = rows(nb.index_file.path, "SELECT text FROM part_text")[0]
    assert len(text) == 60_000 and text.startswith("q\nab ab")
    (other,) = rows(nb.index_file.path, "SELECT length(other) FROM parts")[0]
    assert other >= 100_000  # the word index keeps the whole page


def test_start_with_a_damaged_settings_file_embeds_nothing_until_it_is_readable(tmp_path: Path) -> None:
    """MARGIN_SEARCH=hybrid forces it on, but the private list is UNKNOWN (not empty) while the file is damaged: nothing is embedded and the queue stays."""
    import json
    import time

    from hybrid_index_fakes import HashEmbedder

    from chatstore.hybrid_indexer import HybridIndexer
    from chatstore.hybrid_stamp import IndexStamp
    from chatstore.notebook import PRIVATE_PREF
    from chatstore.prefs import Prefs

    prefs = Prefs(tmp_path / "prefs.json")
    prefs.path.write_text("{not json")
    store = Store(str(tmp_path / "chats.db"))
    store.put("messages", [{"id": "p1", "convId": "priv", "role": "user", "type": "text", "content": "private words zebra", "timestamp": 1.0, "parent": None}])
    embedder, logs = HashEmbedder(), []
    indexer = HybridIndexer(store, None, prefs.snapshot, lambda: embedder, IndexStamp("m", "s"), env={"MARGIN_SEARCH": "hybrid"}, log=logs.append, poll=0.01)
    indexer.start()
    try:
        end = time.monotonic() + 0.5
        while time.monotonic() < end:
            time.sleep(0.02)
        assert embedder.seen == [] and store._db.execute("SELECT COUNT(*) FROM vec_todo").fetchone()[0] == 1
        assert sum("private chat list is unknown" in line for line in logs) == 1 and all("zebra" not in line for line in logs)
        prefs.set(PRIVATE_PREF, json.dumps(["priv"]))  # a good file again, and it lists the chat
        indexer.refresh()
        end = time.monotonic() + 0.5
        while time.monotonic() < end:
            time.sleep(0.02)
        assert embedder.seen == [] and store._db.execute("SELECT COUNT(*) FROM msg_vecs").fetchone()[0] == 0  # the chat is private: still never embedded
        store.put("messages", [{"id": "o1", "convId": "open", "role": "user", "type": "text", "content": "open words", "timestamp": 2.0, "parent": None}])
        end = time.monotonic() + 5
        while not embedder.seen and time.monotonic() < end:
            time.sleep(0.02)
        assert embedder.seen == ["open words"]  # the list is known now, so the queue runs
    finally:
        indexer.close()


def test_d1d_a_late_sync_after_the_chat_was_deleted_adds_no_pages(tmp_path: Path) -> None:
    from chatstore.chat_forget import delete_and_forget

    store, dirs, nb = seeded(tmp_path)
    delete_and_forget(store, "conversations", ["gone"], nb, dirs, None)
    nb.sync("gone", [{"id": "gone-2", "role": "user", "content": "a late message", "timestamp": 2}])
    path = nb.index_file.path
    assert rows(path, "SELECT COUNT(*) FROM part_rows WHERE conv='gone'") == [(0,)]
    assert rows(path, "SELECT COUNT(*) FROM part_text t JOIN part_rows r ON r.rid=t.rid WHERE r.conv='gone'") == [(0,)]
    assert (dirs.notebook("gone") / "log.jsonl").exists()  # the files are still written: only the index and its queue skip the chat


def test_d1e_a_brand_new_chat_whose_conversation_row_is_not_saved_yet_still_indexes(tmp_path: Path) -> None:
    store = Store(str(tmp_path / "chats.db"))
    nb = Notebook(ChatDirs.at(tmp_path / "data"), known=store.knows)
    nb.sync("fresh", [{"id": "f1", "role": "user", "content": "first words", "timestamp": 1}])  # no log yet: a new chat, indexed although it has no conversation row
    assert rows(nb.index_file.path, "SELECT COUNT(*) FROM part_text") == [(1,)]
    nb.sync("fresh", [{"id": "f2", "role": "assistant", "content": "an answer", "timestamp": 2}])  # still unsaved and no longer new: not indexed now ...
    store.put("conversations", [{"id": "fresh", "name": "fresh", "lastModified": 1}])
    assert [r["page"] for r in nb.search("fresh", "answer")] == [1]  # ... but rebuilt in full the first time the saved chat is read
    assert rows(nb.index_file.path, "SELECT text FROM part_text") == [("first words\nan answer",)]
