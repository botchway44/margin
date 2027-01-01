"""Slice S5, Settings half (C-445 plan 2.4 and 2.7): "Remove the meaning index" and the model-file field of the status route. Real HTTP routes, a topic embedder, no model."""

from __future__ import annotations

import sqlite3
from pathlib import Path

from wire_fakes import TopicEmbedder, rig

from chatstore.downloads_api import DownloadManager

CHAT = [("user", "my car needs new tires"), ("assistant", "ok, I will book it"), ("user", "tell me about lodging")]
STATUS_KEYS = {"mode", "model", "queued_messages", "queued_pages", "embedded_messages", "embedded_pages", "waiting", "model_file", "skipped_pieces", "reason"}
REMOVE = "/api/search/hybrid/remove"


def counts(db: Path, *tables: str) -> list[int]:
    with sqlite3.connect(db) as conn:
        return [int(conn.execute(f"SELECT COUNT(*) FROM {t}").fetchone()[0]) for t in tables]


def test_status_keeps_its_fields_and_adds_whether_the_model_file_is_there(tmp_path: Path) -> None:
    here = {"on": False}
    with rig(tmp_path, on=False, model_file=lambda: here["on"]) as r:
        missing = r.json("/api/search/hybrid/status")
        here["on"] = True
        present = r.json("/api/search/hybrid/status")
    assert set(missing) == STATUS_KEYS and missing["model_file"] == "missing" and present["model_file"] == "present"
    assert {k: v for k, v in missing.items() if k != "model_file"} == {k: v for k, v in present.items() if k != "model_file"}


def test_status_without_a_model_file_check_says_missing(tmp_path: Path) -> None:
    with rig(tmp_path, on=False) as r:
        assert r.json("/api/search/hybrid/status")["model_file"] == "missing"
    with rig(tmp_path / "none", indexer=False) as r:
        got = r.json("/api/search/hybrid/status")
    assert set(got) == STATUS_KEYS and got["model_file"] == "missing" and got["mode"] == "off"


def test_remove_deletes_every_vector_and_queue_row_and_the_stamp_and_leaves_words_and_chats(tmp_path: Path) -> None:
    embedder = TopicEmbedder()
    with rig(tmp_path, embedder=embedder, downloads=DownloadManager(tmp_path / "models")) as r:
        r.put_chat("c1", CHAT)
        r.settle()
        before = r.idx.status()
        assert before["embedded_messages"] == 3 and before["embedded_pages"] > 0
        r.prefs["Margin.hybridSearch"] = "0"
        r.idx.refresh()
        r.put_chat("c2", [("user", "a new message while off")])  # queued by the triggers while off
        assert r.idx.status()["queued_messages"] == 1
        words_before = r.json("/api/search/messages?q=car")
        code, body = r.post(REMOVE)
        after = r.idx.status()
        words_after = r.json("/api/search/messages?q=car")
        convs = r.json("/api/search/messages?q=lodging&group=chat")
    assert code == 200 and body == {"removed": True}
    assert (after["embedded_messages"], after["embedded_pages"], after["queued_messages"], after["queued_pages"]) == (0, 0, 0, 0)
    assert words_after == words_before and words_before["items"] and convs["items"]  # word search and the chats are untouched
    db = tmp_path / "chats.db"
    assert counts(db, "msg_vecs", "vec_todo", "vec_failed") == [0, 0, 0] and counts(db, "docs", "docs_fts")[0] > 0
    pages = next(tmp_path.rglob("notebook.sqlite"))
    assert counts(pages, "part_vecs", "part_todo") == [0, 0] and counts(pages, "parts")[0] > 0
    with sqlite3.connect(db) as conn:
        assert {k for (k,) in conn.execute("SELECT key FROM vec_meta")} <= {"private", "private_clean"}  # the stamp is gone, the private list is kept


def test_after_a_remove_turning_it_on_again_embeds_everything_again(tmp_path: Path) -> None:
    with rig(tmp_path, downloads=DownloadManager(tmp_path / "models")) as r:
        r.put_chat("c1", CHAT)
        r.settle()
        before = r.idx.status()
        r.prefs["Margin.hybridSearch"] = "0"
        r.idx.refresh()
        assert r.post(REMOVE)[0] == 200
        r.prefs["Margin.hybridSearch"] = "1"
        r.idx.refresh()
        r.settle()
        after = r.idx.status()
        assert after["embedded_messages"] == 3 and after["embedded_pages"] == before["embedded_pages"] > 0


def test_remove_is_refused_while_it_is_on(tmp_path: Path) -> None:
    with rig(tmp_path, downloads=DownloadManager(tmp_path / "models")) as r:
        r.put_chat("c1", CHAT)
        r.settle()
        code, body = r.post(REMOVE)
        assert code == 409 and "error" in body and r.idx.status()["embedded_messages"] == 3


def test_remove_is_refused_while_a_download_runs(tmp_path: Path, monkeypatch) -> None:
    downloads = DownloadManager(tmp_path / "models")
    with rig(tmp_path, on=False, downloads=downloads) as r:
        r.put_chat("c1", CHAT)
        r.idx.messages.vectors.put("c1-0", "c1", 1.0, [("sha", [1.0] + [0.0] * 383)])
        monkeypatch.setattr(downloads, "running", lambda: True)
        code, body = r.post(REMOVE)
        assert code == 409 and "error" in body and r.idx.status()["embedded_messages"] == 1
        monkeypatch.setattr(downloads, "running", lambda: False)
        assert r.post(REMOVE)[0] == 200 and r.idx.status()["embedded_messages"] == 0


def test_remove_needs_the_page_token_and_gives_no_text_back(tmp_path: Path) -> None:
    with rig(tmp_path, on=False, downloads=DownloadManager(tmp_path / "models")) as r:
        r.put_chat("c1", [("user", "secret words about a car")])
        assert r.post(REMOVE, token="nope")[0] == 403
        code, body = r.post(REMOVE)
        assert code == 200 and "secret" not in str(body)
    assert not any("secret" in line for line in r.log)


def test_remove_keeps_the_model_file_and_its_name(tmp_path: Path) -> None:
    models = tmp_path / "models-embedding"
    models.mkdir()
    (models / "m.gguf").write_bytes(b"x")
    (tmp_path / "server.env").write_text("EMBEDDING_FILE=m.gguf\n")
    with rig(tmp_path / "w", on=False, model_file=lambda: (models / "m.gguf").is_file(), downloads=DownloadManager(tmp_path / "models")) as r:
        assert r.post(REMOVE)[0] == 200
        assert r.json("/api/search/hybrid/status")["model_file"] == "present"
    assert (models / "m.gguf").is_file() and (tmp_path / "server.env").read_text() == "EMBEDDING_FILE=m.gguf\n"


def test_the_model_file_check_follows_embedding_file_then_the_catalog_name(tmp_path: Path) -> None:
    from chatstore import model_catalog
    from chatstore.hybrid_manage import model_file_check

    folder, env = tmp_path / "models-embedding", tmp_path / "server.env"
    folder.mkdir()
    present = model_file_check(env, folder)
    assert present() is False
    env.write_text("EMBEDDING_FILE=named.gguf\n")
    assert present() is False  # named, but not on disk
    (folder / "named.gguf").write_bytes(b"x")
    assert present() is True
    env.write_text("EMBEDDING_FILE=../evil.gguf\n")  # an unsafe name is not read
    assert present() is False
    row = model_catalog.entry("embedding")
    assert row is not None
    (folder / row.file).write_bytes(b"x")
    assert present() is True  # the catalog's own file name counts without a server.env line
