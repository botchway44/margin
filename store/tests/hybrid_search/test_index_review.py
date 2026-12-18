"""Review fixes for slice S3 (C-445): races and failures that the first tests did not force."""

from __future__ import annotations

import json
import threading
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

    def prefs() -> tuple[dict[str, str], str]:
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
