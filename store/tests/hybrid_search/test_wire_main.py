"""Slice S4: `main()` turns the three arguments and `MARGIN_SEARCH` into the indexer and the LocalAccess ports that `make_server` receives (C-445).
Same method as test_background_jobs_wiring.py: `make_server` is replaced by a recorder that stops `main()`, so what it was given is what is checked."""

from __future__ import annotations

import hashlib
import sys
from pathlib import Path

import pytest

from chatstore import models_routes, server, sourcelog, traces
from chatstore.hybrid_indexer import HybridIndexer
from chatstore.local_access import LocalAccess


class Stopped(Exception):
    """Raised by the recorder: main() went no further than make_server."""


def run_main(monkeypatch: pytest.MonkeyPatch, tmp_path: Path, flags: list[str], env: str | None) -> tuple[HybridIndexer, LocalAccess]:
    seen: dict[str, object] = {}

    def record(*args: object, **kwargs: object) -> None:
        seen.update(kwargs)
        raise Stopped

    monkeypatch.setenv("HOME", str(tmp_path))
    monkeypatch.setenv("MARGIN_DATA_DIR", str(tmp_path / "data"))
    monkeypatch.delenv("MARGIN_SEARCH", raising=False)
    if env is not None:
        monkeypatch.setenv("MARGIN_SEARCH", env)
    monkeypatch.setattr(server, "make_server", record)
    monkeypatch.setattr(server.ModelActivity, "start", lambda self: None)
    monkeypatch.setattr(server.ModelWaits, "start", lambda self: None)
    monkeypatch.setattr(server, "configure_outputs", lambda pool: None)
    monkeypatch.setattr(sourcelog, "configure", lambda folder: None)
    monkeypatch.setattr(traces, "configure", lambda url: None)
    monkeypatch.setattr(models_routes, "refresh", lambda folder: None)
    monkeypatch.setattr(sys, "argv", ["chatstore", "--port", "1", "--no-sandbox", "--no-schedule", "--traces-url", "", "--build-id", "t", *flags])
    with pytest.raises(Stopped):
        server.main()
    indexer, access = seen["indexer"], seen["local_access"]
    assert isinstance(indexer, HybridIndexer) and isinstance(access, LocalAccess)
    return indexer, access


def test_an_embedding_url_is_registered_and_the_environment_turns_the_search_on(monkeypatch: pytest.MonkeyPatch, tmp_path: Path) -> None:
    indexer, access = run_main(monkeypatch, tmp_path, ["--embedding-url", "http://127.0.0.1:53997"], "hybrid")
    try:
        assert 53997 in access.ports()  # the shell and the browsers are refused it, like the summary model's port
        assert indexer.status()["mode"] == "on" and indexer.stamp().model_key == "url"
    finally:
        indexer.close()


def test_without_the_environment_or_the_pref_the_search_is_off_whatever_the_arguments(monkeypatch: pytest.MonkeyPatch, tmp_path: Path) -> None:
    indexer, _ = run_main(monkeypatch, tmp_path, ["--embedding-url", "http://127.0.0.1:53997"], None)
    assert indexer.status()["mode"] == "off"


def test_the_environment_beats_the_arguments_both_ways(monkeypatch: pytest.MonkeyPatch, tmp_path: Path) -> None:
    indexer, _ = run_main(monkeypatch, tmp_path, ["--embedding-url", "http://127.0.0.1:53997"], "fts")
    assert indexer.status()["mode"] == "off"


def test_a_model_file_with_the_wrong_checksum_keeps_words_only_with_one_line(monkeypatch: pytest.MonkeyPatch, tmp_path: Path, capsys: pytest.CaptureFixture[str]) -> None:
    model = tmp_path / "bge-small-en-v1.5-q8_0.gguf"
    model.write_bytes(b"not the model")
    indexer, _ = run_main(monkeypatch, tmp_path, ["--embedding-model", str(model)], "hybrid")  # even MARGIN_SEARCH=hybrid cannot turn it on
    err = capsys.readouterr().err
    status = indexer.status()
    assert status["model"] == "missing" and status["reason"] == "the embedding model file does not match its checksum"  # no model process, no worker
    assert err.count("hybrid search stays off (the embedding model file does not match its checksum)") == 1 and str(tmp_path) not in "".join(
        line for line in err.splitlines() if "hybrid search stays off" in line
    )


def test_the_stamp_holds_the_files_real_sha256(monkeypatch: pytest.MonkeyPatch, tmp_path: Path) -> None:
    """The expected sha is the product's; a test file cannot match it, so this checks the stamp with a patched expectation."""
    from chatstore import hybrid_args

    model = tmp_path / "bge-small-en-v1.5-q8_0.gguf"
    model.write_bytes(b"a small fixed file")
    monkeypatch.setattr(hybrid_args, "EXPECTED_SHA256", hashlib.sha256(b"a small fixed file").hexdigest())
    monkeypatch.setattr(hybrid_args, "_catalog_size", lambda: None)  # the real catalog size belongs to the real file
    indexer, _ = run_main(monkeypatch, tmp_path, ["--embedding-model", str(model)], "hybrid")
    try:
        assert indexer.stamp().model_key == model.name and indexer.stamp().model_sha256 == hashlib.sha256(b"a small fixed file").hexdigest()
        assert indexer.status()["mode"] == "on"
    finally:
        indexer.close()
