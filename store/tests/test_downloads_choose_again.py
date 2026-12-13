"""A finished download whose file is gone, and "choose again" (downloads_api.py, docs/plans/change-model.md 3.7, B4 and B6)."""

from __future__ import annotations

import json
from pathlib import Path

import pytest

from chatstore import model_catalog
from chatstore.downloads_api import DownloadBusy, DownloadManager
from chatstore import downloads_routes
from chatstore.firstrun_state import FirstRun
from chatstore.model_catalog import CatalogEntry, CatalogFile

MIB = 1 << 20
FREE = 10**13


@pytest.fixture
def small(monkeypatch: pytest.MonkeyPatch) -> CatalogEntry:
    chat = CatalogEntry("chat", "chat", "chat", "alt", "t/r", "Apache-2.0", 8192, (CatalogFile("chat.gguf", 4 * MIB, "0" * 64),))
    monkeypatch.setattr(model_catalog, "CATALOG", (chat,))
    return chat


def write_state(root: Path, body: dict) -> None:
    root.mkdir(parents=True, exist_ok=True)
    (root / "firstrun.json").write_text(json.dumps(body))


def done_state() -> dict:
    return {"state": "done", "chat": {"id": "chat", "file": "chat.gguf", "source": "download", "state": "done", "verified": ["chat.gguf"]}, "summary": None}


def manager(root: Path) -> DownloadManager:
    return DownloadManager(root / "models", free_bytes=lambda: FREE, state=FirstRun(root, server_env=root / "server.env"))


def test_done_with_the_file_present_stays_done(tmp_path: Path, small: CatalogEntry) -> None:
    write_state(tmp_path, done_state())
    (tmp_path / "models").mkdir()
    (tmp_path / "models" / "chat.gguf").write_bytes(bytes(4 * MIB))
    assert manager(tmp_path).status()["state"] == "done"


def test_done_with_the_file_gone_is_failed_with_plain_words(tmp_path: Path, small: CatalogEntry) -> None:
    write_state(tmp_path, done_state())  # B6: firstrun.json says done, the file was deleted by hand
    status = manager(tmp_path).status()
    assert status["state"] == "failed"
    assert status["message"] == "The model file is gone. Download it again."
    assert status["id"] == "chat"


def test_done_with_a_file_of_the_wrong_size_is_gone_too(tmp_path: Path, small: CatalogEntry) -> None:
    write_state(tmp_path, done_state())
    (tmp_path / "models").mkdir()
    (tmp_path / "models" / "chat.gguf").write_bytes(b"cut short")
    assert manager(tmp_path).status()["state"] == "failed"


def test_the_persons_own_file_that_was_deleted_is_not_a_choice_any_more(tmp_path: Path, small: CatalogEntry) -> None:
    write_state(tmp_path, {"state": "done", "chat": {"id": "", "file": "mine.gguf", "source": "file", "state": "done", "verified": []}, "summary": None})
    (tmp_path / "models").mkdir()
    (tmp_path / "models" / "mine.gguf").symlink_to(tmp_path / "deleted.gguf")
    assert manager(tmp_path).status()["state"] == "idle"


def test_the_persons_own_file_that_is_still_there_stays_chosen(tmp_path: Path, small: CatalogEntry) -> None:
    real = tmp_path / "real.gguf"
    real.write_bytes(b"GGUF")
    write_state(tmp_path, {"state": "done", "chat": {"id": "", "file": "mine.gguf", "source": "file", "state": "done", "verified": []}, "summary": None})
    (tmp_path / "models").mkdir()
    (tmp_path / "models" / "mine.gguf").symlink_to(real)
    assert manager(tmp_path).status()["state"] == "done"


def test_choose_again_goes_back_to_choosing_and_keeps_the_files(tmp_path: Path, small: CatalogEntry) -> None:
    write_state(tmp_path, done_state())
    (tmp_path / "models").mkdir()
    kept = tmp_path / "models" / "chat.gguf"
    kept.write_bytes(bytes(4 * MIB))
    m = manager(tmp_path)
    assert m.status()["state"] == "done"
    m.choose_again()
    assert m.status()["state"] == "idle"
    assert json.loads((tmp_path / "firstrun.json").read_text())["state"] == "choosing"
    assert kept.is_file() and kept.stat().st_size == 4 * MIB  # nothing downloaded is thrown away
    assert manager(tmp_path).status()["state"] == "idle"  # and it survives a restart of the store


def test_choose_again_is_refused_while_a_download_is_running(tmp_path: Path, small: CatalogEntry) -> None:
    write_state(tmp_path, {"state": "downloading", "chat": {"id": "chat", "file": "chat.gguf", "source": "download", "state": "downloading", "verified": []}, "summary": None})
    m = manager(tmp_path)  # restored as paused: still holds the queue
    with pytest.raises(DownloadBusy):
        m.choose_again()


def test_the_route(tmp_path: Path, small: CatalogEntry) -> None:
    write_state(tmp_path, done_state())
    m = manager(tmp_path)
    assert "choose-again" in downloads_routes.ACTIONS
    status, body = downloads_routes.post(m, "choose-again", b"{}")
    assert status == 200 and body["state"] == "idle"


def test_choose_again_never_touches_server_env_or_the_models_folder(tmp_path: Path, small: CatalogEntry) -> None:
    """No data loss: the settings the person saved (Configure writes the same file) and every model file stay exactly as they were."""
    write_state(tmp_path, done_state())
    (tmp_path / "models").mkdir()
    (tmp_path / "models" / "chat.gguf").write_bytes(bytes(4 * MIB))
    (tmp_path / "models" / "mine.gguf").write_bytes(b"GGUF")
    env = "CONTEXT=65536\nCACHE_TYPE=q8_0\nMODEL_FILE=chat.gguf\nSUMMARY_FILE=helper.gguf\n"
    (tmp_path / "server.env").write_text(env)
    before = sorted((p.name, p.stat().st_size) for p in (tmp_path / "models").iterdir())
    manager(tmp_path).choose_again()
    assert (tmp_path / "server.env").read_text() == env
    assert sorted((p.name, p.stat().st_size) for p in (tmp_path / "models").iterdir()) == before
