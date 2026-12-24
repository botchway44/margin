"""Slice S3, life cycle: no thread and no model while off, one thread while on, a clean stop, replies unchanged, the status route (C-445)."""

from __future__ import annotations

import json
import threading
import time
import urllib.error
import urllib.request
from pathlib import Path

from golden_replies import replies
from hybrid_fakes import LOCAL
from hybrid_index_fakes import HashEmbedder, Prefs, drain, message, put_turn, world
from repo_paths import TESTS

from chatstore.chatdirs import ChatDirs
from chatstore.db import Store
from chatstore.hybrid_indexer import HybridIndexer
from chatstore.hybrid_stamp import IndexStamp
from chatstore.notebook import Notebook
from chatstore.server import make_server

GOLDEN = TESTS / "hybrid_search" / "fixtures" / "golden_replies_off.json"


def threads() -> list[str]:
    return [t.name for t in threading.enumerate() if t.name == "meaning-index"]


def until(check, seconds: float = 5.0) -> bool:
    end = time.monotonic() + seconds
    while time.monotonic() < end:
        if check():
            return True
        time.sleep(0.01)
    return False


def test_off_by_default_means_no_thread_no_model_and_no_vectors(tmp_path: Path) -> None:
    w = world(tmp_path)  # no pref at all
    w.indexer.start()
    w.store.put("messages", [message("m1", "c1", "some words")])
    put_turn(w, "c1", [("user", "page words"), ("assistant", "page answer")])
    time.sleep(0.1)
    assert threads() == [] and w.made == [] and w.embedder.calls == 0
    assert w.store._db.execute("SELECT COUNT(*) FROM msg_vecs").fetchone()[0] == 0
    assert w.store._db.execute("SELECT COUNT(*) FROM vec_todo").fetchone()[0] == 1  # only the cheap trigger row


def test_the_environment_can_force_it_off_or_on_over_the_setting(tmp_path: Path) -> None:
    for env, pref, expect in (({"MARGIN_SEARCH": "fts"}, "1", False), ({"MARGIN_SEARCH": "hybrid"}, "0", True), ({}, "1", True), ({}, "0", False)):
        sub = tmp_path / f"{env.get('MARGIN_SEARCH', 'none')}{pref}"
        sub.mkdir()
        store = Store(str(sub / "c.db"))
        made: list[int] = []
        indexer = HybridIndexer(store, None, lambda p=pref: ({"Margin.hybridSearch": p}, "ok"), lambda made=made: made.append(1) or HashEmbedder(), IndexStamp("m", "s"), env=env, poll=0.01)
        indexer.start()
        assert (threads() == ["meaning-index"]) is expect and bool(made) is expect, (env, pref)
        indexer.close()
        assert threads() == []


def test_on_it_runs_one_thread_that_drains_the_queue_and_stamps_the_files(tmp_path: Path) -> None:
    w = world(tmp_path, on=False)
    w.store.put("messages", [message("m1", "c1", "alpha words"), message("m2", "c1", "beta words")])
    put_turn(w, "c1", [("user", "page words"), ("assistant", "page answer")])
    w.prefs["Margin.hybridSearch"] = "1"
    w.indexer.refresh()
    w.indexer.refresh()  # a second settings change does not start a second thread
    assert threads() == ["meaning-index"]
    assert until(lambda: w.indexer.status()["queued_messages"] == 0 and w.indexer.status()["queued_pages"] == 0)
    status = w.indexer.status()
    assert (status["embedded_messages"], status["embedded_pages"], status["mode"], status["model"]) == (2, 1, "on", "ready")
    assert w.store._db.execute("SELECT value FROM vec_meta WHERE key='model_sha256'").fetchone() == ("sha-a",)
    w.store.put("messages", [message("m3", "c1", "gamma words")])  # a new message while it runs
    assert until(lambda: w.indexer.status()["embedded_messages"] == 3)
    w.indexer.close()
    assert threads() == [] and w.embedder.closed >= 1


def test_turning_it_off_stops_the_thread_and_the_model_and_keeps_the_vectors(tmp_path: Path) -> None:
    w = world(tmp_path, on=True)
    w.store.put("messages", [message("m1", "c1", "alpha words")])
    w.indexer.start()
    assert until(lambda: w.indexer.status()["embedded_messages"] == 1)
    w.prefs["Margin.hybridSearch"] = "0"
    w.indexer.refresh()
    assert threads() == [] and w.embedder.closed == 1
    assert w.indexer.status()["mode"] == "off" and w.indexer.status()["embedded_messages"] == 1  # kept
    w.store.put("messages", [message("m2", "c1", "beta words")])
    time.sleep(0.1)
    assert w.indexer.status()["embedded_messages"] == 1 and w.indexer.status()["queued_messages"] == 1  # nothing runs while off
    w.prefs["Margin.hybridSearch"] = "1"
    w.indexer.refresh()
    assert until(lambda: w.indexer.status()["embedded_messages"] == 2) and len(w.made) == 2  # a fresh embedder for the second run
    w.indexer.close()


def test_no_embedder_means_no_thread_and_a_missing_model_status(tmp_path: Path) -> None:
    store = Store(str(tmp_path / "c.db"))
    indexer = HybridIndexer(store, None, lambda: ({"Margin.hybridSearch": "1"}, "ok"), lambda: None, IndexStamp("m", "s"), env={})
    indexer.start()
    assert threads() == []
    assert indexer.status()["mode"] == "on" and indexer.status()["model"] == "missing"


def test_a_stop_while_the_model_is_failing_still_joins(tmp_path: Path) -> None:
    w = world(tmp_path, on=True)
    w.embedder.fail = "the embedding model file is missing"
    w.store.put("messages", [message("m1", "c1", "alpha words")])
    w.indexer.start()
    assert until(lambda: any("paused" in line for line in w.logs))
    assert w.indexer.status()["model"] == "missing" and w.indexer.status()["queued_messages"] == 1  # the queue is intact
    w.indexer.close()
    assert threads() == []


def test_replies_are_byte_identical_to_the_ones_before_the_slice_off_and_on(tmp_path: Path) -> None:
    golden = json.loads(GOLDEN.read_text())
    assert replies(tmp_path / "off" if (tmp_path / "off").mkdir() is None else tmp_path) == golden  # off: triggers write queue rows, replies do not change
    on = tmp_path / "on"
    on.mkdir()
    store = Store(str(on / "chats.db"))
    notebook = Notebook(ChatDirs.at(on / "data"))
    indexer = HybridIndexer(store, notebook.index_file, Prefs({"Margin.hybridSearch": "1"}).snapshot, lambda: HashEmbedder(), IndexStamp("m", "s"), env={}, poll=0.01)
    indexer.start()  # hybrid on, a worker running over the same files while the replies are made
    try:
        assert replies_with(store, notebook) == golden
        assert until(lambda: indexer.status()["queued_messages"] == 0)
    finally:
        indexer.close()


def replies_with(store: Store, notebook: Notebook) -> dict[str, object]:
    """golden_replies.replies() on an existing store and notebook (so a worker can be running over them)."""
    from golden_replies import TURNS, msg

    for conv, turns in TURNS.items():
        store.put("messages", [msg(f"{conv}-{n}", conv, role, text, 1000 + n) for n, (role, text) in enumerate(turns)])
        store.put("conversations", [{"id": conv, "name": f"chat about {conv}", "lastModified": 1}])
    store.put("messages", [msg("tool-1", "c1", "tool", "tool output about Accra", 2000)])
    for conv, turns in TURNS.items():
        notebook.sync(conv, [{"id": f"{conv}-{n}", "role": role, "content": text, "timestamp": 1000 + n} for n, (role, text) in enumerate(turns)])
    out: dict[str, object] = {}
    for q in ("train Accra", "hotel", "rice", "nothing matches this", "tomato OR onions"):
        out[f"messages:{q}"] = store.search_messages(q)
        out[f"messages-limit1:{q}"] = store.search_messages(q, limit=1)
        out[f"chats:{q}"] = store.search_chats(q)
        out[f"notebook:c1:{q}"] = notebook.search("c1", q)
        out[f"notebook:c2:{q}"] = notebook.search("c2", q)
    return json.loads(json.dumps(out))


def get(server, path: str) -> tuple[int, dict]:
    with LOCAL.open(f"http://127.0.0.1:{server.server_port}{path}") as response:
        return response.status, json.loads(response.read())


def test_the_status_route_returns_only_counts_and_words(tmp_path: Path) -> None:
    w = world(tmp_path)
    w.store.put("messages", [message("m1", "c1", "my-secret-phrase-zzz")])
    put_turn(w, "c1", [("user", "my-secret-phrase-zzz page"), ("assistant", "answer")])
    drain(w)
    w.store.put("messages", [message("m2", "c1", "queued my-secret-phrase-zzz")])
    server = make_server(w.store, 0, notebook=w.notebook, indexer=w.indexer)
    threading.Thread(target=server.serve_forever, daemon=True).start()
    try:
        code, body = get(server, "/api/search/hybrid/status")
        raw = json.dumps(body)
    finally:
        server.shutdown()
    assert code == 200
    assert body == {"mode": "off", "model": "missing", "queued_messages": 1, "queued_pages": 0, "embedded_messages": 1, "embedded_pages": 1, "waiting": None, "model_file": "missing", "skipped_pieces": 0, "reason": ""}
    assert "secret" not in raw


def test_the_status_route_without_an_indexer_says_off_with_zeros(tmp_path: Path) -> None:
    server = make_server(Store(str(tmp_path / "c.db")), 0)
    threading.Thread(target=server.serve_forever, daemon=True).start()
    try:
        code, body = get(server, "/api/search/hybrid/status")
    finally:
        server.shutdown()
    assert code == 200 and body == {"mode": "off", "model": "missing", "queued_messages": 0, "queued_pages": 0, "embedded_messages": 0, "embedded_pages": 0, "waiting": None, "model_file": "missing", "skipped_pieces": 0, "reason": ""}


def test_the_status_route_is_refused_on_the_read_channel_like_the_other_reads_it_does_not_name(tmp_path: Path) -> None:
    server = make_server(Store(str(tmp_path / "c.db")), 0)
    threading.Thread(target=server.serve_forever, daemon=True).start()
    try:
        request = urllib.request.Request(f"http://127.0.0.1:{server.server_port}/api/search/hybrid/status", headers={"x-margin-access": "read"})
        try:
            LOCAL.open(request)
            code = 200
        except urllib.error.HTTPError as error:
            code = error.code
    finally:
        server.shutdown()
    assert code == 403  # the assistant's read tools cannot reach it (read_channel.READ_GETS is a short allow-list)
