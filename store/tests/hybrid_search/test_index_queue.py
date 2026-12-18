"""Slice S3, queues: a message is queued exactly when FTS5 indexes it, a page when it is written, and both are cleaned up with their rows (C-445)."""

from __future__ import annotations

import json
import sqlite3
from pathlib import Path

from hybrid_index_fakes import message, world

from chatstore.db import Store
from chatstore.fts import MAX_INDEXED_CHARS
from chatstore.fts_files import FileIndex


def todo(store: Store) -> set[str]:
    return {r[0] for r in store._db.execute("SELECT mid FROM vec_todo")}


def vec(store: Store, mid: str) -> None:
    store._db.execute("INSERT INTO msg_vecs(mid, piece, conv, ts, textsha, vec, code) VALUES (?, 0, 'c1', 1.0, 's', x'00', x'00')", (mid,))
    store._db.commit()


def test_a_message_is_queued_only_when_fts5_indexes_it(tmp_path: Path) -> None:
    store = Store(str(tmp_path / "s.db"))
    store.put("messages", [
        message("m-user", "c1", "plain words"), message("m-asst", "c1", "an answer", role="assistant"),
        message("m-tool", "c1", "tool output", role="tool"), message("m-synth", "c1", "synthetic", isSynthetic=True),
        message("m-empty", "c1", "   "), message("m-system", "c1", "system text", role="system"),
        {**message("m-notext", "c1", "x"), "content": ["not", "text"]},
    ])
    store.put("conversations", [{"id": "c1", "name": "a chat name", "lastModified": 1}])
    assert todo(store) == {"m-user", "m-asst"}
    indexed = {r[0] for r in store._db.execute("SELECT mid FROM docs_fts WHERE kind='message'")}
    assert todo(store) == indexed  # the queue and the word index agree exactly


def test_the_queue_condition_is_the_fts_condition_for_every_shape_of_message(tmp_path: Path) -> None:
    store = Store(str(tmp_path / "s.db"))
    shapes = [message(f"m{i}", "c1", t, role=r, **x) for i, (t, r, x) in enumerate([
        ("hi", "user", {}), ("", "user", {}), ("hi", "assistant", {"isSynthetic": 0}), ("hi", "assistant", {"isSynthetic": 1}), ("hi", "tool", {}), ("\n\t ", "assistant", {}),
    ])]
    store.put("messages", shapes)
    assert todo(store) == {r[0] for r in store._db.execute("SELECT mid FROM docs_fts WHERE kind='message'")} == {"m0", "m2", "m5"}  # FTS5's own `trim` strips spaces only, so a text of tabs and newlines is indexed, and queued; the worker finds no words in it and drops the row


def test_a_message_that_stops_qualifying_loses_its_vectors_and_its_place(tmp_path: Path) -> None:
    store = Store(str(tmp_path / "s.db"))
    store.put("messages", [message("m1", "c1", "hello there")])
    vec(store, "m1")
    store.put("messages", [message("m1", "c1", "   ")])  # edited to nothing: FTS5 drops it
    assert todo(store) == set()
    assert store._db.execute("SELECT COUNT(*) FROM msg_vecs").fetchone()[0] == 0


def test_an_edited_message_loses_its_old_vectors_at_the_edit_and_is_queued_again(tmp_path: Path) -> None:
    """A vector must never hold text FTS5 no longer holds, even while hybrid is off or no model runs: the edit itself drops it."""
    store = Store(str(tmp_path / "s.db"))
    store.put("messages", [message("m1", "c1", "first text")])
    store._db.execute("DELETE FROM vec_todo")
    vec(store, "m1")
    store.put("messages", [message("m1", "c1", "second text")])
    assert todo(store) == {"m1"}
    assert store._db.execute("SELECT COUNT(*) FROM msg_vecs").fetchone()[0] == 0


def test_a_message_saved_again_with_the_same_text_keeps_its_vectors(tmp_path: Path) -> None:
    store = Store(str(tmp_path / "s.db"))
    store.put("messages", [message("m1", "c1", "same text")])
    vec(store, "m1")
    store.put("messages", [message("m1", "c1", "same text", ts=2000.0)])
    assert store._db.execute("SELECT COUNT(*) FROM msg_vecs").fetchone()[0] == 1


def test_a_store_with_the_first_queue_triggers_gets_the_edit_rule_once(tmp_path: Path) -> None:
    path = tmp_path / "v1.db"
    store = Store(str(path))
    store.put("messages", [message("m1", "c1", "first text")])
    store.close()
    old = sqlite3.connect(path)  # as a file written by the first version of the queue: old marker, triggers without the edit rule
    old.executescript("UPDATE fts_meta SET value='queue-v1' WHERE key='triggers'; DROP TRIGGER docs_fts_insert_messages; DROP TRIGGER docs_fts_update_messages;")
    old.commit()
    old.close()
    again = Store(str(path))
    assert again._db.execute("SELECT value FROM fts_meta WHERE key='triggers'").fetchone() == ("queue-v3",)
    vec(again, "m1")
    again.put("messages", [message("m1", "c1", "changed text")])
    assert again._db.execute("SELECT COUNT(*) FROM msg_vecs").fetchone()[0] == 0


def test_deleting_a_message_removes_its_vectors_and_its_queue_row(tmp_path: Path) -> None:
    store = Store(str(tmp_path / "s.db"))
    store.put("messages", [message("m1", "c1", "hello"), message("m2", "c1", "world")])
    vec(store, "m1")
    store.delete("messages", ["m1"])
    assert todo(store) == {"m2"}
    assert store._db.execute("SELECT COUNT(*) FROM msg_vecs").fetchone()[0] == 0


def test_the_worker_text_is_the_indexed_text_cut_at_20000_characters(tmp_path: Path) -> None:
    w = world(tmp_path)
    w.store.put("messages", [message("big", "c1", "word " * 10_000)])
    unit = w.indexer.messages.read("big")
    assert unit is not None
    assert unit.text == ("word " * 10_000)[:MAX_INDEXED_CHARS]  # docs_fts.content, not docs.data
    assert unit.ts == 1000.0 and unit.conv == "c1"


def test_an_old_store_is_migrated_once_without_losing_or_repeating_rows(tmp_path: Path) -> None:
    path = tmp_path / "old.db"
    store = Store(str(path))
    store.put("messages", [message("m1", "c1", "one"), message("m2", "c1", "two"), message("t", "c1", "tool", role="tool")])
    store.close()
    old = sqlite3.connect(path)  # make the file look like one written before the queue: no queue table, old triggers, no marker
    old.executescript(
        "DROP TABLE vec_todo; DROP TABLE vec_meta; DELETE FROM fts_meta WHERE key='triggers';"
        "DROP TRIGGER docs_fts_insert_messages; DROP TRIGGER docs_fts_update_messages; DROP TRIGGER docs_vec_delete;"
    )
    old.commit()
    old.close()
    again = Store(str(path))
    assert todo(again) == {"m1", "m2"}  # backfilled from what FTS5 holds
    assert {r[0] for r in again._db.execute("SELECT mid FROM vec_todo WHERE backfill=1")} == {"m1", "m2"}
    again._db.execute("DELETE FROM vec_todo")
    again._db.commit()
    again.close()
    third = Store(str(path))
    assert todo(third) == set()  # a second open does not queue them again
    third.put("messages", [message("m3", "c1", "three")])
    assert todo(third) == {"m3"}  # and the new triggers work


def test_page_put_queues_text_and_drops_old_vectors_of_that_row_only(tmp_path: Path) -> None:
    index = FileIndex(tmp_path / "nb.sqlite")
    index.put("c1", "1", "my words", "answer", stamp="s", embed="my words\nanswer")
    index.put("c1", "2", "other", "x", embed="other")
    db = sqlite3.connect(tmp_path / "nb.sqlite")
    rids = dict(db.execute("SELECT key, rid FROM part_rows WHERE conv='c1'").fetchall())
    db.executemany("INSERT INTO part_vecs(rid, piece, conv, ts, textsha, vec, code) VALUES (?, 0, 'c1', 1.0, 's', x'00', x'00')", [(rids["1"],), (rids["2"],)])
    db.execute("DELETE FROM part_todo")
    db.commit()
    db.close()
    index.put("c1", "1", "my words", "answer", embed="my words\nanswer")  # same embed text: nothing changes
    index.put("c1", "2", "other", "x", embed="other changed")  # new embed text: this row only
    db = sqlite3.connect(tmp_path / "nb.sqlite")
    assert {r[0] for r in db.execute("SELECT rid FROM part_vecs")} == {rids["1"]}
    assert {r[0] for r in db.execute("SELECT rid FROM part_todo")} == {rids["2"]}
    assert dict(db.execute("SELECT key, rid FROM part_rows").fetchall()) == rids  # the row ids did not move
    assert db.execute("SELECT text FROM part_text WHERE rid=?", (rids["2"],)).fetchone() == ("other changed",)


def test_a_page_without_embed_text_has_nothing_queued(tmp_path: Path) -> None:
    index = FileIndex(tmp_path / "nb.sqlite")
    index.put("c1", "1", "words", "", embed="")
    index.put("c1", "2", "words", "", embed=None)
    db = sqlite3.connect(tmp_path / "nb.sqlite")
    assert db.execute("SELECT COUNT(*) FROM part_todo").fetchone()[0] == db.execute("SELECT COUNT(*) FROM part_text").fetchone()[0] == 0


def test_rebuild_requeues_exactly_that_chats_rows(tmp_path: Path) -> None:
    index = FileIndex(tmp_path / "nb.sqlite")
    index.rebuild("c1", {"1": ("a", "b"), "2": ("c", "d")}, "s1", {"1": "a b", "2": "c d"})
    index.rebuild("c2", {"1": ("x", "y")}, "s1", {"1": "x y"})
    db = sqlite3.connect(tmp_path / "nb.sqlite")
    db.execute("DELETE FROM part_todo")
    db.commit()
    db.close()
    index.rebuild("c1", {"1": ("a", "b"), "2": ("c", "d")}, "s2", {"1": "a b", "2": "c d"})
    db = sqlite3.connect(tmp_path / "nb.sqlite")
    queued = db.execute("SELECT r.conv, r.key FROM part_todo t JOIN part_rows r ON r.rid=t.rid ORDER BY 1, 2").fetchall()
    assert queued == [("c1", "1"), ("c1", "2")]  # c2 was not touched


def test_forget_removes_a_chats_pages_rows_stamp_queue_and_vectors(tmp_path: Path) -> None:
    index = FileIndex(tmp_path / "nb.sqlite")
    index.rebuild("c1", {"1": ("a", "b")}, "s1", {"1": "a b"})
    index.rebuild("c2", {"1": ("x", "y")}, "s1", {"1": "x y"})
    db = sqlite3.connect(tmp_path / "nb.sqlite")
    db.execute("INSERT INTO part_vecs(rid, piece, conv, ts, textsha, vec, code) SELECT rid, 0, conv, 1.0, 's', x'00', x'00' FROM part_rows")
    db.commit()
    db.close()
    index.forget("c1")
    db = sqlite3.connect(tmp_path / "nb.sqlite")
    for table, col in (("parts", "conv"), ("part_rows", "conv"), ("stamps", "conv"), ("part_vecs", "conv")):
        assert db.execute(f"SELECT {col} FROM {table}").fetchall() == [("c2",)], table
    assert db.execute("SELECT COUNT(*) FROM part_todo").fetchone()[0] == db.execute("SELECT COUNT(*) FROM part_text").fetchone()[0] == 1
    assert index.search("a", None, 5) == [] and index.stamp("c1") is None
    assert json.dumps(index.search("x", "c2", 5)) != "[]"
