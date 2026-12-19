"""The meaning-search model (C-445 S5): catalog row `role: "embedding"`, fetched by the existing DownloadManager into models-embedding/.

Real downloads.fetch against a local Range server (fake_hf.py), a tiny pinned catalog. The real catalog row is checked against its pinned numbers.
"""

from __future__ import annotations

import json
import platform
from collections.abc import Iterator
from pathlib import Path

import pytest
from downloads_fakes import MIB, World, until
from downloads_fakes import entry as make_entry

from chatstore import model_catalog, models_catalog_routes
from chatstore.downloads_api import DownloadBusy

GB = 1024**3
SHA = "ec38e8da142596baa913124ae50550de284b6916bf59577ef2f0cb9660c2f514"


def test_the_real_catalog_row_is_the_pinned_embedding_model() -> None:
    e = model_catalog.entry("embedding")
    assert e is not None and e.role == "embedding" and e.tier == "embedding"
    assert (e.repo, e.license, e.file, e.bytes, e.sha256) == ("CompendiumLabs/bge-small-en-v1.5-gguf", "MIT", "bge-small-en-v1.5-q8_0.gguf", 36806944, SHA)
    assert [r.id for r in model_catalog.CATALOG if r.role == "embedding"] == ["embedding"]
    assert e.drafter is None and e.vision is None


def test_the_embedding_row_is_never_a_chat_model_or_the_summary_helper() -> None:
    for ram in (8, 16, 24, 64, 128):
        c = model_catalog.choose(ram * GB, 500 * GB, arch="arm64")
        assert c.pick is None or c.pick.role == "chat"
        assert c.summary is None or c.summary.role == "summary"
    _, body = models_catalog_routes.get(Path("/nonexistent-margin-test"), None)
    rows, summary = body["entries"], body["summary"]
    assert isinstance(rows, list) and all(isinstance(r, dict) and r["id"] != "embedding" for r in rows)
    assert summary is None or (isinstance(summary, dict) and summary["id"] != "embedding")
    assert platform.machine()  # the route reads the real machine; only the lists are asserted


@pytest.fixture
def emb_world(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> Iterator[World]:
    for name in ("no_proxy", "NO_PROXY"):
        monkeypatch.setenv(name, "127.0.0.1")  # the fake server is on this machine, whatever http_proxy says (the CI lesson: proxies)
    w = World(tmp_path, monkeypatch, pace=0.0)
    row, data = make_entry("embed", "embedding", [2 * MIB], 500)
    w.hf.files.update(data)
    monkeypatch.setattr(model_catalog, "CATALOG", (*model_catalog.CATALOG, row))
    yield w
    for m in w.managers:
        for role in ("chat", "summary", "embedding"):
            try:
                m.cancel(False, role)
            except (DownloadBusy, ValueError):
                pass
        m.wait(5)
    w.hf.stop()


def test_it_is_fetched_into_models_embedding_and_named_in_server_env(emb_world: World) -> None:
    m = emb_world.manager()
    m.start_embedding("embed")
    m.wait(30)
    data = emb_world.tmp / "data"
    assert (data / "models-embedding" / "embed.gguf").stat().st_size == 2 * MIB
    assert not list((data / "models").glob("embed*")) and not list((data / "models-summary").glob("embed*")) and not list(data.rglob("*.part"))
    assert emb_world.env() == "EMBEDDING_FILE=embed.gguf\n"
    status = m.status()
    assert isinstance(status["embedding"], dict) and status["embedding"]["state"] == "done"
    saved = json.loads((data / "firstrun.json").read_text())
    assert saved["state"] == "done" and saved["embedding"]["state"] == "done"


def test_a_wrong_checksum_is_refused_and_never_gets_the_final_name(emb_world: World) -> None:
    emb_world.hf.corrupt.add("embed.gguf")
    m = emb_world.manager()
    m.start_embedding("embed")
    m.wait(30)
    status = m.status()
    assert isinstance(status["embedding"], dict) and status["embedding"]["state"] == "failed"
    folder = emb_world.tmp / "data" / "models-embedding"
    assert not (folder / "embed.gguf").exists() and not list(folder.glob("*.part"))
    assert "EMBEDDING_FILE" not in emb_world.env()


def test_only_the_embedding_row_can_be_fetched_this_way(emb_world: World) -> None:
    m = emb_world.manager()
    for bad in ("chat", "helper", "nope"):
        with pytest.raises(ValueError):
            m.start_embedding(bad)
    assert emb_world.hf.requests == []
    with pytest.raises(ValueError):
        m.start("embed")  # not a chat model
    with pytest.raises(ValueError):
        m.start("chat", "embed")  # not the summary helper
    with pytest.raises(ValueError):
        m.start_summary("embed")


def test_it_waits_its_turn_behind_a_running_download_and_is_set_up_once(emb_world: World) -> None:
    m = emb_world.manager()
    emb_world.hf.pace = 0.004
    m.start("chat", "helper")
    with pytest.raises(DownloadBusy):
        m.start_embedding("embed")
    m.wait(30)
    until(lambda: m.status()["state"] == "done")
    m.start_embedding("embed")
    m.wait(30)
    assert emb_world.env() == "MODEL_FILE=chat.gguf\nSUMMARY_FILE=helper.gguf\nEMBEDDING_FILE=embed.gguf\n"
    with pytest.raises(ValueError, match="already"):
        m.start_embedding("embed")
    assert (emb_world.tmp / "data" / "models" / "chat.gguf").is_file() and (emb_world.tmp / "data" / "models-summary" / "helper.gguf").is_file()


def test_a_restart_keeps_a_finished_embedding_download(emb_world: World) -> None:
    m = emb_world.manager()
    m.start_embedding("embed")
    m.wait(30)
    again = emb_world.manager()
    status = again.status()
    assert isinstance(status["embedding"], dict) and status["embedding"]["state"] == "done"


def test_the_route_starts_it_checks_the_body_and_old_replies_have_no_embedding_key(emb_world: World) -> None:
    from chatstore import downloads_routes

    m = emb_world.manager()
    assert "embedding" not in m.status()
    assert "start-embedding" in downloads_routes.ACTIONS
    assert downloads_routes.post(m, "start-embedding", b"{}")[0] == 400
    assert downloads_routes.post(m, "start-embedding", json.dumps({"id": "chat"}).encode())[0] == 400
    assert downloads_routes.post(m, "pause", json.dumps({"role": 7}).encode())[0] == 400
    code, body = downloads_routes.post(m, "start-embedding", json.dumps({"id": "embed"}).encode())
    assert code == 200 and isinstance(body["embedding"], dict)
    m.wait(30)
    final = m.status()["embedding"]
    assert isinstance(final, dict) and final["state"] == "done"


def test_starting_the_summary_model_later_keeps_a_finished_embedding_item(emb_world: World) -> None:
    m = emb_world.manager()
    m.start_embedding("embed")
    m.wait(30)
    m.start_summary("helper")
    m.wait(30)
    status = m.status()
    assert isinstance(status["embedding"], dict) and status["embedding"]["state"] == "done"
    saved = json.loads((emb_world.tmp / "data" / "firstrun.json").read_text())
    assert saved["embedding"]["state"] == "done" and saved["summary"]["state"] == "done"
    assert sorted(emb_world.env().splitlines()) == ["EMBEDDING_FILE=embed.gguf", "SUMMARY_FILE=helper.gguf"]


def test_the_small_download_is_allowed_when_the_memory_cannot_be_read(emb_world: World) -> None:
    m = emb_world.manager()
    m._ram = lambda: None
    m.start_embedding("embed")
    m.wait(30)
    assert emb_world.env() == "EMBEDDING_FILE=embed.gguf\n"
    with pytest.raises(ValueError, match="memory"):
        m.start_summary("helper")  # the unreadable memory still refuses the other models


def test_a_finished_download_starts_the_search_worker_with_nobody_asking_for_the_status(emb_world: World) -> None:
    """The hook, not the status poll: Settings is closed, the person switched the search on before the model was there."""
    import hashlib

    from hybrid_index_fakes import Prefs as PrefBook

    from chatstore.db import Store
    from chatstore.hybrid_args import embedding_setup
    from chatstore.hybrid_indexer import HybridIndexer
    from chatstore.hybrid_manage import model_file_path

    data = emb_world.tmp / "data"
    blob = emb_world.hf.files["embed.gguf"]
    got = embedding_setup(
        None, None, 600.0, "llama-server", data / "logs", data, expected_sha=hashlib.sha256(blob).hexdigest(), log=lambda line: None,
        locate=model_file_path(data / "server.env", data / "models-embedding"),
    )
    made: list[object] = []

    def make() -> object:
        embedder = got.make_embedder()
        made.append(embedder)
        return embedder

    indexer = HybridIndexer(Store(str(emb_world.tmp / "c.db")), None, PrefBook({"Margin.hybridSearch": "1"}).snapshot, make, got.current_stamp, env=got.env({}))
    m = emb_world.manager()
    m.on_embedding_ready = indexer.refresh
    try:
        indexer.start()
        assert made == [None] and indexer._thread is None  # on, but no model yet
        m.start_embedding("embed")
        m.wait(30)
        until(lambda: indexer._thread is not None, 10)
        assert made[-1] is not None and got.stamp.model_key == "embed.gguf"
    finally:
        indexer.close()


def test_the_hook_is_not_called_for_a_failed_download(emb_world: World) -> None:
    emb_world.hf.corrupt.add("embed.gguf")
    called: list[int] = []
    m = emb_world.manager()
    m.on_embedding_ready = lambda: called.append(1)
    m.start_embedding("embed")
    m.wait(30)
    assert called == []


def test_a_file_of_the_wrong_size_does_not_count_as_set_up_so_it_can_be_fetched_again(emb_world: World) -> None:
    m = emb_world.manager()
    folder = emb_world.tmp / "data" / "models-embedding"
    folder.mkdir(parents=True)
    (folder / "embed.gguf").write_bytes(b"not the model")
    (emb_world.tmp / "data" / "server.env").write_text("EMBEDDING_FILE=embed.gguf\n")
    m.start_embedding("embed")  # not refused as "already set up"
    m.wait(30)
    assert (folder / "embed.gguf").stat().st_size == 2 * MIB
    with pytest.raises(ValueError, match="already"):
        m.start_embedding("embed")
