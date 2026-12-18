"""Review fixes for slice S3 (C-445): races and failures that the first tests did not force."""

from __future__ import annotations

import json
import threading
from collections.abc import Mapping
from pathlib import Path

from hybrid_index_fakes import drain, message, world

from chatstore.notebook import PRIVATE_PREF


def owners(w) -> set[str]:
    return {r[0] for r in w.store._db.execute("SELECT DISTINCT mid FROM msg_vecs")}


def test_b1_two_list_updates_cannot_interleave_and_undo_the_newer_one(tmp_path: Path) -> None:
    """A worker pass that read the OLD list must not write it back after the settings route applied the NEW one."""
    w = world(tmp_path)
    w.store.put("messages", [message("p1", "priv", "private words zebra")])
    reading, release = threading.Event(), threading.Event()
    slow = threading.current_thread()  # the test thread is NOT the slow reader
    real = w.indexer.prefs

    def prefs() -> tuple[Mapping[str, str], str]:
        data = real()  # read now ...
        if threading.current_thread().name == "slow-reader" and not reading.is_set():
            reading.set()
            release.wait(5)  # ... and be slow before the caller uses it
        return data

    w.indexer.prefs = prefs
    a = threading.Thread(target=w.indexer._sync_private, name="slow-reader")
    a.start()
    assert reading.wait(5)
    w.prefs[PRIVATE_PREF] = json.dumps(["priv"])  # the person lists the chat
    b = threading.Thread(target=w.indexer.refresh, name="route")
    b.start()
    b.join(0.3)  # without a lock b finishes here; with one it waits for a
    release.set()
    a.join(5)
    b.join(5)
    assert slow is not None and not a.is_alive() and not b.is_alive()
    assert w.indexer.is_private("priv")  # the newer list won
    drain(w)
    assert w.embedder.seen == [] and owners(w) == set()


def real_prefs_indexer(tmp_path: Path, listed: list[str]):
    """An indexer over a REAL Prefs file (a damaged one is set aside and reads as nothing)."""
    from hybrid_index_fakes import HashEmbedder

    from chatstore.chatdirs import ChatDirs
    from chatstore.db import Store
    from chatstore.hybrid_indexer import HybridIndexer
    from chatstore.hybrid_stamp import IndexStamp
    from chatstore.notebook import Notebook
    from chatstore.prefs import Prefs

    prefs = Prefs(tmp_path / "prefs.json")
    prefs.set(PRIVATE_PREF, json.dumps(listed))
    store = Store(str(tmp_path / "chats.db"))
    notebook = Notebook(ChatDirs.at(tmp_path / "data"))
    indexer = HybridIndexer(store, notebook.index_file, prefs.snapshot, lambda: HashEmbedder(), IndexStamp("m", "s"), idle=lambda: True, env={})
    return prefs, store, indexer


def test_b2_a_damaged_settings_file_never_takes_a_chat_off_the_private_list(tmp_path: Path) -> None:
    from hybrid_index_fakes import Clock, HashEmbedder

    from chatstore.hybrid_worker import IndexWorker

    prefs, store, indexer = real_prefs_indexer(tmp_path, ["priv"])
    assert indexer.is_private("priv")
    prefs.path.write_text("{not json")  # damaged behind the store's back
    store.put("messages", [message("p1", "priv", "private words zebra")])
    for _ in range(2):  # the first read sets the file aside, the second finds it gone
        indexer.refresh()
        assert indexer.is_private("priv")  # frozen, not emptied
    embedder = HashEmbedder()
    worker = IndexWorker(indexer.sources, embedder, indexer.is_private, lambda: True, clock=Clock())
    while worker.step():
        pass
    assert embedder.seen == [] and store._db.execute("SELECT COUNT(*) FROM msg_vecs").fetchone()[0] == 0
    prefs.set(PRIVATE_PREF, json.dumps([]))  # a good file again, but the chat was never seen in a readable snapshot since the damage: it stays private
    indexer.refresh()
    assert indexer.is_private("priv")
    prefs.set(PRIVATE_PREF, json.dumps(["priv"]))  # the person lists it again ...
    indexer.refresh()
    prefs.set(PRIVATE_PREF, json.dumps([]))  # ... and takes it off: two readable snapshots with the key agree
    indexer.refresh()
    assert not indexer.is_private("priv")


def test_b4_a_chat_listed_between_read_and_commit_gets_no_vector(tmp_path: Path) -> None:
    """The private check INSIDE the write's transaction: the worker read the row while the chat was open, the person lists it while the model works."""
    from hybrid_index_fakes import HashEmbedder

    from chatstore.hybrid_worker import IndexWorker

    w = world(tmp_path)
    w.store.put("messages", [message("p1", "priv", "private words zebra")])

    class Listing(HashEmbedder):
        def embed(self, texts: list[str]):
            w.prefs[PRIVATE_PREF] = json.dumps(["priv"])
            w.indexer._sync_private()  # what the settings route does, while the model is busy
            return super().embed(texts)

    IndexWorker(w.indexer.sources, Listing(), w.indexer.is_private, lambda: True, w.logs.append, w.clock).step()
    assert owners(w) == set()
    assert w.store._db.execute("SELECT COUNT(*) FROM msg_vecs").fetchone()[0] == 0


def test_s1_a_message_moved_to_another_chat_with_the_same_text_gets_its_chat_and_time_refreshed(tmp_path: Path) -> None:
    w = world(tmp_path)
    w.store.put("messages", [message("m1", "A", "same words here", ts=1000.0)])
    drain(w)
    calls = w.embedder.calls
    w.store.put("messages", [message("m1", "B", "same words here", ts=5000.0)])
    drain(w)
    assert w.embedder.calls == calls  # the text did not change: not embedded again
    assert w.store._db.execute("SELECT conv, ts FROM msg_vecs WHERE mid='m1'").fetchall() == [("B", 5000.0)]
    assert w.store._db.execute("SELECT conv, ts FROM docs_fts WHERE mid='m1'").fetchall() == [("B", 5000)]


def run_all(w, embedder, limit: int = 50) -> int:
    from chatstore.hybrid_worker import IndexWorker

    worker = IndexWorker(w.indexer.sources, embedder, w.indexer.is_private, lambda: True, w.logs.append, w.clock)
    steps = 0
    while steps < limit and worker.step():
        steps += 1
    return steps


def test_s2_one_bad_row_does_not_stall_the_queue_and_is_dropped_after_three_attempts(tmp_path: Path) -> None:
    from array import array

    from hybrid_index_fakes import HashEmbedder

    class Nan(HashEmbedder):
        def embed(self, texts: list[str]):
            out = super().embed([t if "poison-zzz" not in t else "x" for t in texts])
            return [array("f", [float("nan")] * 12) if "poison-zzz" in t else v for t, v in zip(texts, out, strict=True)]

    for mode in ("nan vector", "embed raises"):
        sub = tmp_path / mode.replace(" ", "-")
        sub.mkdir()
        w = world(sub)
        w.store.put("messages", [message(f"g{i:02d}", "c1", f"good words number {i}") for i in range(20)] + [message("bad", "c1", "poison-zzz row")])

        class Raises(HashEmbedder):
            def embed(self, texts: list[str]):
                if any("poison-zzz" in t for t in texts):
                    raise ValueError(texts[0])
                return super().embed(texts)

        run_all(w, Nan() if mode == "nan vector" else Raises())
        assert w.store._db.execute("SELECT COUNT(DISTINCT mid) FROM msg_vecs").fetchone()[0] == 20, mode
        assert w.store._db.execute("SELECT COUNT(*) FROM vec_todo").fetchone()[0] == 0, mode  # the bad row left the queue
        assert len(w.logs) == 1 and "ValueError" in w.logs[0] and "poison" not in w.logs[0], (mode, w.logs)


def test_n2_a_worker_that_did_not_stop_in_time_is_not_joined_by_a_second_one(tmp_path: Path, monkeypatch) -> None:
    import time

    from hybrid_index_fakes import HashEmbedder

    from chatstore import hybrid_indexer

    monkeypatch.setattr(hybrid_indexer, "JOIN_WAIT", 0.05)
    entered, release = threading.Event(), threading.Event()

    class Stuck(HashEmbedder):
        def embed(self, texts: list[str]):
            entered.set()
            release.wait(10)  # a request that outlives the join
            return super().embed(texts)

    w = world(tmp_path, on=True)
    w.indexer.make_embedder = lambda: Stuck()
    w.store.put("messages", [message("m1", "c1", "some words")])
    w.indexer.start()
    assert entered.wait(5)

    def workers() -> int:
        return sum(1 for t in threading.enumerate() if t.name == "meaning-index" and t.is_alive())

    w.prefs["Margin.hybridSearch"] = "0"
    w.indexer.refresh()  # the join times out
    assert w.indexer._thread is not None and workers() == 1  # the reference is kept
    w.prefs["Margin.hybridSearch"] = "1"
    w.indexer.refresh()
    assert workers() == 1  # no second worker beside the one still stopping
    release.set()
    end = time.monotonic() + 5
    while workers() and time.monotonic() < end:
        time.sleep(0.01)
    w.indexer.close()
    assert workers() == 0


class RealParsing:
    """A LlamaEmbedder with its REAL reply parsing over a fake `post`: a text with POISON comes back as NaN, one with WRONGSIZE as 3 numbers."""

    def __init__(self) -> None:
        import contextlib

        from chatstore.hybrid_embedder import LlamaEmbedder

        class Server:
            ready = True

            def check(self) -> None: ...

            def warm(self) -> None: ...

            @contextlib.contextmanager
            def use(self, start: bool = True):
                yield "http://127.0.0.1:1"

            def close(self) -> None: ...

        self.calls = 0
        self.embedder = LlamaEmbedder(Server(), post=self.post)

    def post(self, url: str, body: dict, timeout: float) -> object:
        self.calls += 1
        vectors = []
        for i, t in enumerate(body["input"]):
            vec = [float("nan")] * 384 if "POISON" in t else [1.0, 2.0, 3.0] if "WRONGSIZE" in t else [1.0] + [0.0] * 383
            vectors.append({"index": i, "embedding": vec})
        return {"data": vectors}


def test_s2_with_the_real_reply_parsing_one_bad_row_among_good_ones_is_dropped_and_the_rest_go_through(tmp_path: Path) -> None:
    for bad in ("POISON", "WRONGSIZE"):
        sub = tmp_path / bad
        sub.mkdir()
        w = world(sub)
        w.store.put("messages", [message(f"m{i:02d}", "c1", f"good row {i}") for i in range(20)] + [message("zz", "c1", f"{bad} row")])
        real = RealParsing()
        run_all(w, real.embedder)
        db = w.store._db
        assert db.execute("SELECT COUNT(DISTINCT mid) FROM msg_vecs").fetchone()[0] == 20, bad
        assert db.execute("SELECT COUNT(*) FROM vec_todo").fetchone()[0] == 0, bad
        assert db.execute("SELECT COUNT(*) FROM vec_failed").fetchone()[0] == 0, bad  # cleaned when the row was dropped
        assert len(w.logs) == 1 and "skipped one row" in w.logs[0] and bad not in w.logs[0], (bad, w.logs)
        assert real.calls < 40, real.calls


def test_s2_a_batch_where_every_row_is_bad_pauses_the_worker_instead_of_burning_attempts(tmp_path: Path) -> None:
    from chatstore.hybrid_worker import IndexWorker

    w = world(tmp_path)
    w.store.put("messages", [message(f"b{i:02d}", "c1", f"POISON row {i}") for i in range(64)])
    w.store._db.execute("UPDATE vec_todo SET backfill=1")
    w.store._db.commit()
    real = RealParsing()
    worker = IndexWorker(w.indexer.sources, real.embedder, w.indexer.is_private, lambda: True, w.logs.append, w.clock)
    assert worker.step() is False and worker.paused
    assert real.calls <= 70  # the batch once, then each row once
    assert worker.step() is False and real.calls <= 70  # paused: nothing more is sent
    db = w.store._db
    assert db.execute("SELECT COUNT(*) FROM vec_todo").fetchone()[0] == 64 and db.execute("SELECT COUNT(*) FROM vec_failed").fetchone()[0] == 0
    assert len(w.logs) == 1 and "paused" in w.logs[0]


def test_s2_a_model_that_is_unavailable_pauses_and_burns_no_attempts(tmp_path: Path) -> None:
    from chatstore.hybrid_worker import IndexWorker

    w = world(tmp_path)
    w.store.put("messages", [message(f"m{i}", "c1", f"row {i}") for i in range(5)])
    w.embedder.fail = "server down"
    worker = IndexWorker(w.indexer.sources, w.embedder, w.indexer.is_private, lambda: True, w.logs.append, w.clock)
    for _ in range(5):
        worker.step()
        w.clock.now += 10_000
    assert w.store._db.execute("SELECT COUNT(*) FROM vec_failed").fetchone()[0] == 0 and w.store._db.execute("SELECT COUNT(*) FROM vec_todo").fetchone()[0] == 5


def test_n2b_on_again_while_the_old_worker_is_stuck_starts_one_worker_when_it_ends(tmp_path: Path, monkeypatch) -> None:
    import time

    from hybrid_index_fakes import HashEmbedder

    from chatstore import hybrid_indexer

    monkeypatch.setattr(hybrid_indexer, "JOIN_WAIT", 0.05)
    entered, release = threading.Event(), threading.Event()

    class Stuck(HashEmbedder):
        def embed(self, texts: list[str]):
            if not release.is_set():
                entered.set()
                release.wait(10)
            return super().embed(texts)

    def workers() -> int:
        return sum(1 for t in threading.enumerate() if t.name == "meaning-index" and t.is_alive())

    w = world(tmp_path, on=True)
    emb = Stuck()
    w.indexer.make_embedder = lambda: emb
    w.store.put("messages", [message("m1", "c1", "some words")])
    w.indexer.start()
    assert entered.wait(5)
    w.prefs["Margin.hybridSearch"] = "0"
    w.indexer.refresh()
    w.prefs["Margin.hybridSearch"] = "1"
    w.indexer.refresh()
    assert workers() == 1
    release.set()
    end = time.monotonic() + 5
    while time.monotonic() < end and not (workers() == 1 and w.indexer._thread is not None and w.indexer._thread.is_alive() and w.indexer._stop is not None):
        time.sleep(0.01)
    time.sleep(0.2)
    w.store.put("messages", [message("m2", "c1", "new words after")])
    end = time.monotonic() + 5
    while time.monotonic() < end and "new words after" not in emb.seen:
        time.sleep(0.01)
    assert workers() == 1 and "new words after" in emb.seen  # one worker is running again, with no further settings change
    w.indexer.close()
    assert workers() == 0


def failed_rows(w) -> int:
    return w.store._db.execute("SELECT COUNT(*) FROM vec_failed").fetchone()[0]


def mark_failed(w, key: str) -> None:
    w.store._db.execute("INSERT INTO vec_failed(key, attempts) VALUES (?, 2)", (key,))
    w.store._db.commit()


def test_n8_failure_counts_go_with_the_row_on_delete_edit_and_purge(tmp_path: Path) -> None:
    w = world(tmp_path)
    w.store.put("messages", [message("m1", "c1", "one"), message("m2", "c1", "two"), message("m3", "c2", "three")])
    for k in ("m1", "m2", "m3"):
        mark_failed(w, k)
    w.store.delete("messages", ["m1"])
    assert failed_rows(w) == 2  # delete
    w.store.put("messages", [message("m2", "c1", "two, edited")])
    assert failed_rows(w) == 1  # an edit gives the row a fresh start
    w.indexer.messages.purge_conv("c2")
    assert failed_rows(w) == 0  # purge (a chat listed as private)
    w.store.put("messages", [message("m4", "c1", "four")])
    mark_failed(w, "m4")
    w.store.put("messages", [message("m4", "c1", "four")])
    assert failed_rows(w) == 1  # saved again with the same words: the count stays


def test_n8_page_failure_counts_go_with_the_page(tmp_path: Path) -> None:
    import sqlite3

    from chatstore.fts_files import FileIndex

    index = FileIndex(tmp_path / "nb.sqlite")
    index.rebuild("c1", {"1": ("a", "b"), "2": ("c", "d")}, "s", {"1": "a b", "2": "c d"})
    db = sqlite3.connect(tmp_path / "nb.sqlite")
    db.execute("INSERT INTO vec_failed SELECT CAST(rid AS TEXT), 2 FROM part_rows")
    db.commit()
    index.put("c1", "1", "a", "b", embed="a b changed")  # the page text changed
    assert db.execute("SELECT COUNT(*) FROM vec_failed").fetchone()[0] == 1
    index.forget("c1")
    assert db.execute("SELECT COUNT(*) FROM vec_failed").fetchone()[0] == 0
