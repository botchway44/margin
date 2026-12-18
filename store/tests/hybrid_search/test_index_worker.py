"""Slice S3, the worker: what it embeds, in what order, how it backs off, and the version stamp (C-445)."""

from __future__ import annotations

import sqlite3
from pathlib import Path

from hybrid_index_fakes import (
    HashEmbedder,
    drain,
    message,
    put_turn,
    tables,
    vector_of,
    world,
)

from chatstore.hybrid_stamp import IndexStamp
from chatstore.hybrid_text import pieces, text_sha
from chatstore.hybrid_worker import BACKOFF, NEW_BATCH, OLD_BATCH, IndexWorker


def mids(w, table: str = "msg_vecs") -> set[str]:
    return {r[0] for r in w.store._db.execute(f"SELECT DISTINCT mid FROM {table}")}


def test_a_queued_message_gets_vectors_from_the_indexed_text_and_leaves_the_queue(tmp_path: Path) -> None:
    w = world(tmp_path)
    w.store.put("messages", [message("m1", "c1", "alpha beta", ts=1234.5)])
    drain(w)
    row = w.store._db.execute("SELECT conv, ts, textsha, vec FROM msg_vecs WHERE mid='m1'").fetchone()
    assert row[0] == "c1" and row[1] == 1234.5  # exactly the message's own timestamp
    assert row[2] == text_sha("alpha beta")
    assert w.indexer.messages.vectors.search(vector_of("alpha beta"), limit=1)[0].key == "m1"
    assert w.store._db.execute("SELECT COUNT(*) FROM vec_todo").fetchone()[0] == 0
    assert w.embedder.seen == ["alpha beta"]


def test_a_long_message_is_cut_into_pieces_and_every_piece_is_stored(tmp_path: Path) -> None:
    w = world(tmp_path)
    text = " ".join(["word"] * 600)  # 2999 characters: four pieces of at most 900
    w.store.put("messages", [message("m1", "c1", text)])
    drain(w)
    assert w.indexer.messages.vectors.shas("m1") == [text_sha(p) for p in pieces(text)]
    assert len(pieces(text)) == 4


def test_new_rows_are_embedded_while_the_model_is_busy_but_old_rows_wait_for_idle(tmp_path: Path) -> None:
    w = world(tmp_path)
    w.store.put("messages", [message("old", "c1", "old words")])
    w.store._db.execute("UPDATE vec_todo SET backfill=1")  # as if it came from the migration
    w.store._db.commit()
    w.store.put("messages", [message("new", "c1", "new words")])
    w.idle[0] = False
    drain(w)
    assert mids(w) == {"new"}  # backfill waits while the chat model works
    w.idle[0] = True
    drain(w)
    assert mids(w) == {"new", "old"}


def test_without_an_idle_check_nothing_is_backfilled(tmp_path: Path) -> None:
    w = world(tmp_path)
    w.store.put("messages", [message("old", "c1", "old words")])
    w.store._db.execute("UPDATE vec_todo SET backfill=1")
    w.store._db.commit()
    worker = IndexWorker(w.indexer.sources, w.embedder, w.indexer.is_private, None, w.logs.append, w.clock)
    assert worker.step() is False and mids(w) == set()


def test_batches_are_small_for_new_rows_and_64_for_old_rows(tmp_path: Path) -> None:
    w = world(tmp_path)
    w.store.put("messages", [message(f"m{i:03d}", "c1", f"text number {i}") for i in range(100)])
    worker = IndexWorker(w.indexer.sources, w.embedder, w.indexer.is_private, lambda: True, w.logs.append, w.clock)
    assert worker.step() and len(mids(w)) == NEW_BATCH == 8
    w.store._db.execute("UPDATE vec_todo SET backfill=1")
    w.store._db.commit()
    before = len(mids(w))
    assert worker.step() and len(mids(w)) - before == OLD_BATCH == 64


def test_an_unchanged_text_is_not_embedded_again(tmp_path: Path) -> None:
    w = world(tmp_path)
    w.store.put("messages", [message("m1", "c1", "same text")])
    drain(w)
    calls = w.embedder.calls
    w.store.put("messages", [message("m1", "c1", "same text", ts=2000.0)])  # saved again with the same words
    assert w.store._db.execute("SELECT COUNT(*) FROM vec_todo").fetchone()[0] == 1
    drain(w)
    assert w.embedder.calls == calls and w.store._db.execute("SELECT COUNT(*) FROM vec_todo").fetchone()[0] == 0


def test_a_changed_text_replaces_its_vectors(tmp_path: Path) -> None:
    w = world(tmp_path)
    w.store.put("messages", [message("m1", "c1", "first text")])
    drain(w)
    w.store.put("messages", [message("m1", "c1", "second text here")])
    drain(w)
    assert w.indexer.messages.vectors.shas("m1") == [text_sha("second text here")]


def test_a_row_deleted_or_unindexed_before_its_turn_is_dropped_without_embedding(tmp_path: Path) -> None:
    w = world(tmp_path)
    w.store.put("messages", [message("m1", "c1", "gone soon")])
    w.store._db.execute("DELETE FROM docs_fts WHERE mid='m1'")  # no longer in the word index
    w.store._db.commit()
    drain(w)
    assert w.embedder.seen == [] and mids(w) == set()
    assert w.store._db.execute("SELECT COUNT(*) FROM vec_todo").fetchone()[0] == 0


def test_text_without_words_is_dropped_from_the_queue(tmp_path: Path) -> None:
    w = world(tmp_path)
    w.store.put("messages", [message("m1", "c1", "\n\t")])
    drain(w)
    assert w.embedder.seen == [] and w.store._db.execute("SELECT COUNT(*) FROM vec_todo").fetchone()[0] == 0


def test_a_message_changed_while_it_was_being_embedded_gets_no_stale_vector(tmp_path: Path) -> None:
    w = world(tmp_path)
    w.store.put("messages", [message("m1", "c1", "before")])

    class Racing(HashEmbedder):
        def embed(self, texts: list[str]):
            w.store.put("messages", [message("m1", "c1", "after the edit")])  # the person edits it while the model works
            return super().embed(texts)

    w.embedder = Racing()
    worker = IndexWorker(w.indexer.sources, w.embedder, w.indexer.is_private, lambda: True, w.logs.append, w.clock)
    worker.step()
    assert mids(w) == set()  # the vector of "before" was refused
    assert w.store._db.execute("SELECT mid FROM vec_todo").fetchall() == [("m1",)]
    w.embedder = HashEmbedder()
    worker.embedder = w.embedder
    worker.step()
    assert w.indexer.messages.vectors.shas("m1") == [text_sha("after the edit")]


def test_a_message_deleted_while_it_was_being_embedded_gets_no_vector(tmp_path: Path) -> None:
    w = world(tmp_path)
    w.store.put("messages", [message("m1", "c1", "doomed")])

    class Racing(HashEmbedder):
        def embed(self, texts: list[str]):
            w.store.delete("messages", ["m1"])
            return super().embed(texts)

    worker = IndexWorker(w.indexer.sources, Racing(), w.indexer.is_private, lambda: True, w.logs.append, w.clock)
    worker.step()
    assert mids(w) == set()  # nothing traceable to a message that FTS5 no longer holds


def test_an_unavailable_embedder_backs_off_one_five_then_thirty_minutes_and_keeps_the_queue(tmp_path: Path) -> None:
    w = world(tmp_path)
    w.store.put("messages", [message("m1", "c1", "queued text")])
    w.embedder.fail = "the embedding model file is missing"
    worker = IndexWorker(w.indexer.sources, w.embedder, w.indexer.is_private, lambda: True, w.logs.append, w.clock)
    waits = []
    for _ in range(4):
        assert worker.step() is False
        waits.append(worker._retry_at - w.clock.now)
        assert worker.step() is False  # paused: it does not call the embedder again
        w.clock.now = worker._retry_at
    assert waits == [60.0, 300.0, 1800.0, 1800.0] and BACKOFF == (60.0, 300.0, 1800.0)
    assert w.store._db.execute("SELECT mid FROM vec_todo").fetchall() == [("m1",)]  # the queue is intact
    w.embedder.fail = ""
    assert worker.step() is True and mids(w) == {"m1"}
    assert worker._failures == 0


def test_log_lines_never_hold_the_text_being_embedded(tmp_path: Path) -> None:
    w = world(tmp_path)
    w.store.put("messages", [message("m1", "c1", "my-secret-phrase-zzz")])
    w.embedder.fail = "the embedding model file is missing"
    drain(w)
    assert w.logs and all("my-secret-phrase-zzz" not in line for line in w.logs)

    class Boom(HashEmbedder):
        def embed(self, texts: list[str]):
            raise KeyError(texts[0])  # an error whose text is the person's words

    (tmp_path / "two").mkdir()
    w2 = world(tmp_path / "two")
    w2.store.put("messages", [message("m1", "c1", "my-secret-phrase-zzz")])
    worker = IndexWorker(w2.indexer.sources, Boom(), w2.indexer.is_private, lambda: True, w2.logs.append, w2.clock)
    while worker.step():  # nothing was ever embedded and the only row fails: the model is blamed, the worker pauses
        pass
    assert w2.logs and all("my-secret-phrase-zzz" not in line for line in w2.logs) and "KeyError" in w2.logs[0]


def test_a_changed_stamp_empties_every_vector_and_re_embeds_everything(tmp_path: Path) -> None:
    w = world(tmp_path)
    w.store.put("messages", [message("m1", "c1", "stable words"), message("m2", "c1", "more words")])
    put_turn(w, "c1", [("user", "ask something"), ("assistant", "an answer")])
    for source in w.indexer.sources:
        assert source.apply_stamp(IndexStamp("bge-small", "sha-a")) is True  # a fresh file has no stamp: it queues everything, once
    drain(w)
    before = w.embedder.seen.copy()
    assert before and mids(w) == {"m1", "m2"}
    assert [s.apply_stamp(IndexStamp("bge-small", "sha-a")) for s in w.indexer.sources] == [False, False]  # same stamp: untouched
    assert drain(w) == 0
    old = w.store._db.execute("SELECT vec FROM msg_vecs WHERE mid='m1'").fetchone()[0]
    assert [s.apply_stamp(IndexStamp("bge-small", "sha-b")) for s in w.indexer.sources] == [True, True]  # the model file changed
    assert mids(w) == set()  # old vectors are gone BEFORE anything is re-embedded: never mixed
    assert w.store._db.execute("SELECT COUNT(*) FROM vec_todo").fetchone()[0] == 2
    drain(w)
    assert mids(w) == {"m1", "m2"} and len(w.embedder.seen) == 2 * len(before)
    assert w.store._db.execute("SELECT vec FROM msg_vecs WHERE mid='m1'").fetchone()[0] == old  # the deterministic embedder gives the same bytes
    stored = dict(w.store._db.execute("SELECT key, value FROM vec_meta").fetchall())
    assert stored["model_sha256"] == "sha-b" and stored["byte_order"] in ("little", "big") and stored["piece_chars"] == "900" and stored["dimension"] == "384"


def test_every_field_of_the_stamp_counts_including_the_byte_order(tmp_path: Path) -> None:
    w = world(tmp_path)
    w.store.put("messages", [message("m1", "c1", "words")])
    base = IndexStamp("bge-small", "sha-a")
    w.indexer.messages.apply_stamp(base)
    drain(w)
    for other in (IndexStamp("other", "sha-a"), IndexStamp("bge-small", "sha-a", dimension=768), IndexStamp("bge-small", "sha-a", prefix="x"), IndexStamp("bge-small", "sha-a", piece_chars=500),
                  IndexStamp("bge-small", "sha-a", format_version="2"), IndexStamp("bge-small", "sha-a", byte_order="big" if base.byte_order == "little" else "little")):
        assert w.indexer.messages.apply_stamp(other) is True, other
        w.indexer.messages.apply_stamp(base)


def test_pages_are_embedded_with_the_page_number_as_the_tie_key(tmp_path: Path) -> None:
    w = world(tmp_path)
    put_turn(w, "c1", [("user", "plan the trip"), ("assistant", "book the train")])
    put_turn(w, "c1", [("user", "second turn words"), ("assistant", "second answer")], first=3)
    drain(w)
    rows = w.notebook.index_file.connection()[0]().execute("SELECT r.key, v.ts, v.conv FROM part_vecs v JOIN part_rows r ON r.rid=v.rid ORDER BY r.key").fetchall()
    assert rows == [("1", 1.0, "c1"), ("2", 2.0, "c1")]  # the page number, not a time
    assert "plan the trip book the train" in w.embedder.seen  # the person's words and the answer, cut into pieces at spaces


def test_rebuilding_a_chat_twice_gives_byte_identical_tables(tmp_path: Path) -> None:
    w = world(tmp_path)
    put_turn(w, "c1", [("user", "plan the trip"), ("assistant", "book the train")])
    put_turn(w, "c1", [("user", "more words"), ("assistant", "more answers")], first=3)
    path = w.notebook.index_file.path
    names = ("part_rows", "part_text", "part_todo", "part_vecs", "parts_content", "stamps")
    snapshots = []
    for _ in range(2):
        entries = w.notebook._entries(w.notebook._dir("c1"))
        by_page: dict[int, list[dict]] = {}
        for e in entries:
            by_page.setdefault(e["page"], []).append(e)
        w.notebook.index_file.rebuild("c1", {str(p): w.notebook._page_parts(es) for p, es in by_page.items()}, "same", {str(p): w.notebook._page_embed(es) for p, es in by_page.items()})
        before_drain = tables(path, ("part_todo",))
        drain(w)
        snapshots.append((before_drain, tables(path, names)))
    assert snapshots[0] == snapshots[1]
    assert len(snapshots[0][1]["part_vecs"]) == 2 and snapshots[0][0]["part_todo"] != []


def test_rebuild_drops_the_chats_vectors_before_they_are_made_again(tmp_path: Path) -> None:
    w = world(tmp_path)
    put_turn(w, "c1", [("user", "plan the trip"), ("assistant", "book the train")])
    put_turn(w, "c2", [("user", "other chat"), ("assistant", "other answer")])
    drain(w)
    db = sqlite3.connect(w.notebook.index_file.path)
    assert db.execute("SELECT COUNT(DISTINCT conv) FROM part_vecs").fetchone()[0] == 2
    db.close()
    w.notebook.index_file.rebuild("c1", {"1": ("plan the trip", "book the train")}, "x", {"1": "plan the trip\nbook the train"})
    db = sqlite3.connect(w.notebook.index_file.path)
    assert {r[0] for r in db.execute("SELECT conv FROM part_vecs")} == {"c2"}  # c1's are gone and queued, c2's untouched
    assert db.execute("SELECT COUNT(*) FROM part_todo").fetchone()[0] == 1


def test_the_embedder_is_asked_for_the_pieces_of_a_batch_in_requests_of_at_most_64(tmp_path: Path) -> None:
    w = world(tmp_path)
    w.store.put("messages", [message(f"m{i}", "c1", " ".join(["w"] * 700)) for i in range(5)])  # 1399 characters: two pieces each
    sizes: list[int] = []

    class Counting(HashEmbedder):
        def embed(self, texts: list[str]):
            sizes.append(len(texts))
            return super().embed(texts)

    w.store._db.execute("UPDATE vec_todo SET backfill=1")
    w.store._db.commit()
    IndexWorker(w.indexer.sources, Counting(), w.indexer.is_private, lambda: True, w.logs.append, w.clock).step()
    assert sizes == [10] # 5 messages, 2 pieces each, one request
