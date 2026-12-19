"""C-462: GET /api/search/hybrid/status says the model file is present when the file given with --embedding-model is in use, wherever it is on disk (not only in models-embedding/)."""

from __future__ import annotations

from pathlib import Path

import pytest
from test_wire_main import run_main

from chatstore.hybrid_indexer import HybridIndexer


def given_status(monkeypatch: pytest.MonkeyPatch, tmp_path: Path, model: Path) -> str:
    indexer, _ = run_main(monkeypatch, tmp_path, ["--embedding-model", str(model)], "hybrid")
    try:
        assert isinstance(indexer, HybridIndexer)
        return str(indexer.status()["model_file"])
    finally:
        indexer.close()


def test_a_given_model_file_outside_the_models_folder_reads_present(monkeypatch: pytest.MonkeyPatch, tmp_path: Path) -> None:
    model = tmp_path / "elsewhere" / "my-own-embedder.gguf"
    model.parent.mkdir()
    model.write_bytes(b"some model")
    assert given_status(monkeypatch, tmp_path, model) == "present"


def test_a_given_model_file_that_does_not_exist_reads_missing(monkeypatch: pytest.MonkeyPatch, tmp_path: Path) -> None:
    assert given_status(monkeypatch, tmp_path, tmp_path / "elsewhere" / "gone.gguf") == "missing"


def test_a_given_link_is_still_refused(monkeypatch: pytest.MonkeyPatch, tmp_path: Path) -> None:
    real = tmp_path / "real.gguf"
    real.write_bytes(b"some model")
    link = tmp_path / "link.gguf"
    link.symlink_to(real)
    assert given_status(monkeypatch, tmp_path / "home", link) == "missing"


def test_the_downloaded_file_still_reads_present_without_an_argument(monkeypatch: pytest.MonkeyPatch, tmp_path: Path) -> None:
    from chatstore import model_catalog

    row = model_catalog.entry("embedding")
    assert row is not None
    folder = tmp_path / "data" / "models-embedding"
    folder.mkdir(parents=True)
    (folder / row.file).write_bytes(b"downloaded")
    indexer, _ = run_main(monkeypatch, tmp_path, [], "hybrid")
    try:
        assert indexer.status()["model_file"] == "present"
    finally:
        indexer.close()
