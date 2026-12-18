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

    def prefs() -> dict[str, str]:
        data = dict(real())  # read now ...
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
