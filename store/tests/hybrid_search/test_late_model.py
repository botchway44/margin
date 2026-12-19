"""Slice S4 fix list 2 (C-445): a model file that was not there at start (the S5 download) is checked against its sha256 before it is used, and the stamp is made from the verified file."""

from __future__ import annotations

import hashlib
from pathlib import Path

from hybrid_index_fakes import Prefs as PrefBook

from chatstore.db import Store
from chatstore.hybrid_args import embedding_setup
from chatstore.hybrid_config import IDLE_SECONDS
from chatstore.hybrid_embedder import LlamaEmbedder
from chatstore.hybrid_indexer import HybridIndexer
from chatstore.hybrid_stamp import IndexStamp

RIGHT = b"the file the download made"
RIGHT_SHA = hashlib.sha256(RIGHT).hexdigest()
NAME = "bge-small-en-v1.5-q8_0.gguf"


def late_setup(tmp_path: Path, lines: list[str], by_locate: bool = False):
    folder = tmp_path / "models-embedding"
    path = folder / NAME
    return embedding_setup(
        None if by_locate else str(path), None, IDLE_SECONDS, "llama-server", tmp_path / "logs", tmp_path,
        expected_sha=RIGHT_SHA, log=lines.append, locate=(lambda: path if path.is_file() else None) if by_locate else None,
    ), path


def put(path: Path, content: bytes) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_bytes(content)


def test_the_right_file_that_appears_after_the_start_is_used_and_the_stamp_is_made_from_it(tmp_path: Path) -> None:
    for by_locate in (False, True):
        lines: list[str] = []
        got, path = late_setup(tmp_path / str(by_locate), lines, by_locate)
        assert got.make_embedder() is None and got.stamp == IndexStamp("none", "")  # nothing yet: not an error
        put(path, RIGHT)
        embedder = got.make_embedder()
        assert isinstance(embedder, LlamaEmbedder) and lines == []
        assert got.stamp == IndexStamp(NAME, RIGHT_SHA) and got.config.model_sha256 == RIGHT_SHA and got.config.model_path == path and got.reason == ""
        embedder.close()


def test_a_junk_file_that_appears_after_the_start_is_refused_once_and_the_reason_is_shown(tmp_path: Path) -> None:
    for by_locate in (False, True):
        lines: list[str] = []
        got, path = late_setup(tmp_path / str(by_locate), lines, by_locate)
        put(path, b"someone else's file")
        assert got.make_embedder() is None and got.make_embedder() is None  # asked twice: still words only
        assert lines == ["chatstore: hybrid search stays off (the embedding model file does not match its checksum); words only"] and str(tmp_path) not in lines[0]
        assert got.stamp == IndexStamp("none", "") and got.reason == "the embedding model file does not match its checksum"
        put(path, RIGHT + b"!")  # a changed file is looked at again
        assert got.make_embedder() is None and len(lines) == 2
        put(path, RIGHT)  # the real file replaces it: used
        embedder = got.make_embedder()
        assert embedder is not None and got.reason == "" and got.stamp == IndexStamp(NAME, RIGHT_SHA)
        embedder.close()


def test_the_status_picks_up_a_finished_download_by_itself_and_names_the_reason(tmp_path: Path) -> None:
    lines: list[str] = []
    got, path = late_setup(tmp_path, lines)
    indexer = HybridIndexer(Store(str(tmp_path / "c.db")), None, PrefBook({"Margin.hybridSearch": "1"}).snapshot, got.make_embedder, got.current_stamp, env=got.env({}),
                            model_file=path.is_file, reason=lambda: got.reason)
    try:
        indexer.start()
        assert indexer.status()["reason"] == "model not downloaded" and indexer.status()["model"] == "missing"
        put(path, b"junk")
        assert indexer.status()["reason"] == "the embedding model file does not match its checksum" and len(lines) == 1
        put(path, RIGHT)
        assert indexer.status()["reason"] == "" and indexer.status()["mode"] == "on"  # started now: the file was checked first
        assert indexer.stamp() == IndexStamp(NAME, RIGHT_SHA)
    finally:
        indexer.close()
