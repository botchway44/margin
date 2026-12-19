"""W5 review blockers: the rebuild takes only the current path, two restores never interleave, and old page summaries never sit under new pages."""

from __future__ import annotations

import json
import threading
import urllib.error
import urllib.request
from pathlib import Path

import pytest

from chatstore import sourcelog
from chatstore.chatdirs import ChatDirs
from chatstore.db import Store
from chatstore.notebook import Notebook
from chatstore.notebook_restore import restore, stored_messages
from chatstore.server import make_server


@pytest.fixture
def w(tmp_path: Path):
    store = Store(str(tmp_path / "chats.db"))
    dirs = ChatDirs.at(tmp_path / "data")
    return store, dirs, Notebook(dirs)


def row(mid: str, conv: str, ts: int, role: str, parent: str | None, content: str) -> dict:
    return {"id": mid, "convId": conv, "timestamp": ts, "role": role, "type": "text", "parent": parent, "content": content}


def long_chat(store: Store, conv: str, count: int, text: str = "message") -> None:
    rows = [row("root", conv, 0, "system", None, "")]
    rows += [row(f"m{i:05d}", conv, 1000 + i, "user" if i % 2 == 0 else "assistant", "root", f"{text} {i}") for i in range(count)]
    store.put("messages", rows)


def texts(nb: Notebook, dirs: ChatDirs, conv: str) -> list[str]:
    return [e["text"] for e in nb._entries(dirs.notebook(conv))]


def test_b1_a_regenerated_reply_never_enters_the_rebuilt_notebook(w):
    store, dirs, nb = w
    conv = "c-1"
    store.put("messages", [row("root", conv, 0, "system", None, ""), row("u1", conv, 1, "user", "root", "q"), row("a1", conv, 2, "assistant", "u1", "REJECTED ANSWER"),
                           row("a1b", conv, 3, "assistant", "u1", "kept answer")])
    store.put("conversations", [{"id": conv, "name": "x", "lastModified": 1, "currNode": "a1b"}])
    nb.sync(conv, [{"id": "u1", "role": "user", "content": "q", "timestamp": 1}, {"id": "a1b", "role": "assistant", "content": "kept answer", "timestamp": 3}])
    assert [m["id"] for m in stored_messages(store, conv)] == ["u1", "a1b"]
    assert restore(nb, store, conv)["rebuilt"] is False  # the page already wrote the whole path
    assert texts(nb, dirs, conv) == ["q", "kept answer"]
    (dirs.notebook(conv) / "log.jsonl").unlink()  # and a lost log comes back with the path only
    assert restore(nb, store, conv)["rebuilt"] is True
    assert texts(nb, dirs, conv) == ["q", "kept answer"]


def test_b2_three_restores_at_once_keep_every_entry_once_in_order_and_every_old_copy(w):
    store, dirs, nb = w
    conv = "c-2"
    long_chat(store, conv, 3000)
    errors: list[BaseException] = []

    def go() -> None:
        try:
            restore(nb, store, conv)
        except BaseException as error:  # the test reports any crash of a worker thread
            errors.append(error)

    threads = [threading.Thread(target=go) for _ in range(3)]
    [t.start() for t in threads]
    [t.join() for t in threads]
    ids = [e["id"] for e in nb._entries(dirs.notebook(conv))]
    assert errors == [] and len(ids) == 3000 and len(set(ids)) == 3000 and ids == sorted(ids)


def test_b2_a_second_set_aside_in_the_same_second_never_overwrites_the_first(w):
    store, dirs, nb = w
    conv = "c-3"
    nb.sync(conv, [{"id": "gone", "role": "user", "content": "ONLY IN OLD LOG", "timestamp": 1}])  # a message later deleted from chats.db
    long_chat(store, conv, 40)
    assert restore(nb, store, conv)["rebuilt"] is True
    nb.sync(conv, [{"id": "again", "role": "user", "content": "ONLY IN SECOND OLD LOG", "timestamp": 2000}])
    (dirs.notebook(conv) / "log.jsonl").write_text(json.dumps({"id": "x"}) + "\n")  # a short log again, inside the same second
    restore(nb, store, conv)
    kept = "".join(p.read_text() for p in dirs.notebook(conv).glob("log.before-rebuild-*.jsonl"))
    assert "ONLY IN OLD LOG" in kept and len(list(dirs.notebook(conv).glob("log.before-rebuild-*.jsonl"))) == 2


def test_b3_an_old_page_summary_is_set_aside_not_shown_under_the_new_page(w):
    store, dirs, nb = w
    conv = "c-4"
    long_chat(store, conv, 400)
    nb.sync(conv, stored_messages(store, conv)[-200:])  # what the page sent: the latest 200
    nb.summarize_pending(conv, lambda page: "SUMMARY-OF: " + page.split("\n")[2][:40], limit=1)
    assert "SUMMARY-OF" in nb.index(conv)
    assert restore(nb, store, conv)["rebuilt"] is True
    assert "SUMMARY-OF" not in nb.index(conv)
    assert not (dirs.notebook(conv) / "pages" / "0001.summary.txt").exists()
    assert len(list((dirs.notebook(conv) / "pages").glob("0001.summary.before-rebuild-*.txt"))) == 1  # moved, not deleted


def test_a_missing_chat_id_is_a_400_not_the_chat_called_none(tmp_path: Path):
    store, dirs = Store(str(tmp_path / "c.db")), ChatDirs.at(tmp_path / "d")
    nb = Notebook(dirs)
    server = make_server(store, 0, notebook=nb, chat_dirs=dirs)
    threading.Thread(target=server.serve_forever, daemon=True).start()
    try:
        for path, body in (("/api/notebook/rebuild", {}), ("/api/notebook/rebuild", {"conv": 5}), ("/api/notebook/sync", {"messages": []})):
            req = urllib.request.Request(f"http://127.0.0.1:{server.server_port}{path}", data=json.dumps(body).encode(), headers={"content-type": "application/json"})
            with pytest.raises(urllib.error.HTTPError) as caught:
                urllib.request.urlopen(req)
            assert caught.value.code == 400 and "None" not in caught.value.read().decode()
        assert not list(dirs.root.glob("**/None*"))
    finally:
        server.shutdown()


def test_a_rebuild_is_written_to_the_notebook_log(w, tmp_path: Path):
    store, dirs, nb = w
    sourcelog.configure(tmp_path / "logs")
    try:
        long_chat(store, "c-5", 10)
        restore(nb, store, "c-5")
        assert "restore.rebuilt" in (tmp_path / "logs" / "notebook.log").read_text()
    finally:
        sourcelog.configure(None)


def chain(store: Store, conv: str, count: int) -> list[str]:
    rows = [row("root", conv, 0, "system", None, "")]
    parent = "root"
    for i in range(count):
        rows.append(row(f"m{i:06d}", conv, 10 + i, "user" if i % 2 == 0 else "assistant", parent, f"y {i}"))
        parent = f"m{i:06d}"
    store.put("messages", rows)
    store.put("conversations", [{"id": conv, "name": "x", "lastModified": 1, "currNode": parent}])
    return [r["id"] for r in rows[1:]]


def test_a_live_sync_during_a_rebuild_waits_and_the_log_stays_in_order(w, monkeypatch: pytest.MonkeyPatch):
    from chatstore import notebook_restore
    from chatstore.notebook_restore import synced
    store, dirs, nb = w
    conv = "c-6"
    chain(store, conv, 1000)
    latest = stored_messages(store, conv)[-200:]
    nb.sync(conv, latest)  # the page's live sync before the log was lost: only the latest 200
    real = notebook_restore.rebuild

    def slow(*args, **kwargs):
        threading.Thread(target=lambda: synced(nb, conv, latest)).start()  # the page syncs again, right after the old log was set aside
        import time
        time.sleep(0.4)
        return real(*args, **kwargs)

    monkeypatch.setattr(notebook_restore, "rebuild", slow)
    restore(nb, store, conv)
    import time
    time.sleep(0.5)
    ids = [e["id"] for e in nb._entries(dirs.notebook(conv))]
    assert len(ids) == 1000 and len(set(ids)) == 1000 and ids == sorted(ids)


def test_a_rebuild_is_one_pass_not_quadratic(w):
    import time
    store, dirs, nb = w
    conv = "c-7"
    chain(store, conv, 12000)
    start = time.time()
    assert restore(nb, store, conv)["rebuilt"] is True
    # 2.5s locally, 6.1s on a loaded CI runner; a quadratic pass over 12000 entries takes minutes
    assert time.time() - start < 20.0, "the rebuild is quadratic again"
    assert len(nb.logged_ids(conv)) == 12000


def test_a_chat_with_branches_is_whole_when_its_path_is_logged_and_stray_log_ids_do_not_count(w):
    store, dirs, nb = w
    conv = "c-8"
    store.put("messages", [row("root", conv, 0, "system", None, ""), row("u1", conv, 1, "user", "root", "q"), row("a1", conv, 2, "assistant", "u1", "rej"),
                           row("a1b", conv, 3, "assistant", "u1", "kept")])
    store.put("conversations", [{"id": conv, "name": "x", "lastModified": 1, "currNode": "a1b"}])
    nb.sync(conv, [{"id": "u1", "role": "user", "content": "q", "timestamp": 1}, {"id": "ghost1", "role": "user", "content": "g", "timestamp": 1},
                   {"id": "ghost2", "role": "assistant", "content": "g", "timestamp": 1}])  # 3 logged, but a1b (on the path) is missing
    assert restore(nb, store, conv)["rebuilt"] is True
    assert "kept" in texts(nb, dirs, conv)
    assert restore(nb, store, conv)["rebuilt"] is False


def test_a_summary_written_after_a_rebuild_never_lands_beside_a_new_page(w):
    from chatstore.notebook_restore import synced
    store, dirs, nb = w
    conv = "c-9"
    rows = [row("r", conv, 0, "system", None, "")]
    parent = "r"
    for i in range(400):
        rows.append(row(f"m{i:04d}", conv, 10 + i, "user" if i % 2 == 0 else "assistant", parent, f"TOPIC{i // 2}"))
        parent = f"m{i:04d}"
    store.put("messages", rows)
    store.put("conversations", [{"id": conv, "name": "x", "currNode": parent, "lastModified": 1}])
    synced(nb, conv, stored_messages(store, conv)[-200:])  # a short log: its page 1 is about TOPIC100
    started = threading.Event()

    def slow(text: str) -> str:
        import time
        started.set()
        time.sleep(0.5)
        return "summary of " + text.split("TOPIC")[1].split()[0][:4]

    worker = threading.Thread(target=lambda: nb.summarize_pending(conv, slow, 1))
    worker.start()
    started.wait()
    assert restore(nb, store, conv)["rebuilt"] is True  # page 1 is now about TOPIC0
    worker.join()
    assert "TOPIC0" in nb.page(conv, 1)
    assert not (dirs.notebook(conv) / "pages" / "0001.summary.txt").exists()
    assert nb.summarize_pending(conv, lambda text: "summary of " + text.split("TOPIC")[1].split()[0], 1)["summarized"] == 1  # the new page is summarized on the next run
    assert (dirs.notebook(conv) / "pages" / "0001.summary.txt").read_text() == "summary of 0"
