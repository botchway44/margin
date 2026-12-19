"""Slice S4: the store arguments, the environment switch, the model checksum and the port registration (C-445 plan 2.4, 2.7)."""

from __future__ import annotations

import argparse
import hashlib
import socket
import subprocess
import time
from collections.abc import Iterator
from contextlib import contextmanager
from pathlib import Path

from hybrid_fakes import LOCAL, fake_llama_server
from hybrid_index_fakes import Prefs as PrefBook
from wire_fakes import rig

from chatstore.db import Store
from chatstore.hybrid_args import EXPECTED_SHA256, add_arguments, embedding_setup
from chatstore.hybrid_config import IDLE_SECONDS, search_enabled
from chatstore.hybrid_embedder import LlamaEmbedder
from chatstore.hybrid_indexer import HybridIndexer
from chatstore.hybrid_stamp import IndexStamp
from chatstore.local_access import LocalAccess
from chatstore.prefs import Prefs

MODEL_BYTES = b"not a real model, but a fixed file"
MODEL_SHA = hashlib.sha256(MODEL_BYTES).hexdigest()


def model_file(folder: Path, content: bytes = MODEL_BYTES) -> Path:
    path = folder / "bge-small-en-v1.5-q8_0.gguf"
    path.write_bytes(content)
    return path


def setup(tmp_path: Path, model: Path | None = None, url: str | None = None, lines: list[str] | None = None, ports: list[int] | None = None, expected: str = MODEL_SHA):
    return embedding_setup(
        str(model) if model else None, url, IDLE_SECONDS, "llama-server", tmp_path / "logs", tmp_path,
        expected_sha=expected, log=(lines if lines is not None else []).append, on_port=(ports if ports is not None else []).append,
    )


def test_the_expected_checksum_is_the_one_in_the_plan() -> None:
    assert EXPECTED_SHA256 == "ec38e8da142596baa913124ae50550de284b6916bf59577ef2f0cb9660c2f514"


def test_the_three_arguments_and_their_defaults() -> None:
    parser = argparse.ArgumentParser()
    add_arguments(parser)
    none = parser.parse_args([])
    assert (none.embedding_model, none.embedding_url, none.embedding_idle) == (None, None, IDLE_SECONDS)
    some = parser.parse_args(["--embedding-model", "/m/bge.gguf", "--embedding-url", "http://127.0.0.1:9", "--embedding-idle", "30"])
    assert (some.embedding_model, some.embedding_url, some.embedding_idle) == ("/m/bge.gguf", "http://127.0.0.1:9", 30.0)


def test_no_argument_gives_the_config_and_stamp_there_were_before(tmp_path: Path) -> None:
    got = setup(tmp_path)
    assert got.config.model_path is None and got.config.url == "" and got.stamp == IndexStamp("none", "") and got.usable
    assert got.make_embedder() is None  # nothing to run: no thread, no process, and the stored stamp is left alone


def test_the_stamp_and_the_config_come_from_the_file_actually_checked(tmp_path: Path) -> None:
    path = model_file(tmp_path)
    got = setup(tmp_path, path)
    assert got.usable and got.config.model_sha256 == MODEL_SHA and got.config.model_path == path
    assert got.stamp == IndexStamp("bge-small-en-v1.5-q8_0.gguf", MODEL_SHA)
    assert got.config.log_path == tmp_path / "logs" / "embedding-model.log" and got.config.pid_path == tmp_path / "embedding-model.pid"


def test_a_file_that_is_not_the_expected_one_keeps_hybrid_on_words_with_one_line_and_a_reason(tmp_path: Path) -> None:
    lines: list[str] = []
    got = setup(tmp_path, model_file(tmp_path, b"someone else's file"), lines=lines)
    assert got.make_embedder() is None and got.make_embedder() is None
    assert lines == ["chatstore: hybrid search stays off (the embedding model file does not match its checksum); words only"]
    assert str(tmp_path) not in lines[0]  # no path in the log line
    assert got.reason == "the embedding model file does not match its checksum" and got.stamp == IndexStamp("none", "")
    # an indexer built with that setup never starts a thread or a model, whatever the pref says, and says why
    indexer = HybridIndexer(Store(str(tmp_path / "c.db")), None, PrefBook({"Margin.hybridSearch": "1"}).snapshot, got.make_embedder, got.current_stamp, env=got.env({}), reason=lambda: got.reason)
    indexer.start()
    assert indexer.status()["model"] == "missing" and indexer.status()["reason"] == got.reason


def test_a_usable_setup_leaves_the_environment_to_the_caller(tmp_path: Path) -> None:
    assert setup(tmp_path, model_file(tmp_path)).env({"MARGIN_SEARCH": "hybrid"}) is None


def test_the_environment_beats_the_pref_both_ways() -> None:
    assert search_enabled("0", {"MARGIN_SEARCH": "hybrid"}) and not search_enabled("1", {"MARGIN_SEARCH": "fts"})
    assert search_enabled("1", {}) and not search_enabled("0", {}) and not search_enabled(None, {})


def test_a_model_that_is_not_downloaded_yet_is_not_an_error_and_nothing_is_wiped(tmp_path: Path) -> None:
    lines: list[str] = []
    got = setup(tmp_path, tmp_path / "models-embedding" / "bge-small-en-v1.5-q8_0.gguf", lines=lines)
    assert got.usable and lines == [] and got.make_embedder() is None and got.stamp == IndexStamp("none", "")


def test_a_url_that_is_not_loopback_turns_hybrid_off_for_the_run(tmp_path: Path) -> None:
    lines: list[str] = []
    got = setup(tmp_path, url="http://203.0.113.9:8080", lines=lines)
    assert not got.usable and got.make_embedder() is None
    assert lines == ["chatstore: hybrid search is off for this run (the embedding url must be a loopback address with a port); words only"]


def test_a_url_port_is_registered_with_local_access_so_the_shell_and_browsers_are_refused_it(tmp_path: Path) -> None:
    ports: list[int] = []
    got = setup(tmp_path, url="http://127.0.0.1:53999", ports=ports)
    assert got.usable and ports == [53999] and got.stamp == IndexStamp("url", "")
    access = LocalAccess(Prefs(tmp_path / "prefs.json"), tmp_path, (8123, 8124))
    setup_with_access = embedding_setup(None, "http://127.0.0.1:53999", IDLE_SECONDS, "llama-server", tmp_path / "logs", tmp_path, log=lambda line: None, on_port=access.add_port)
    assert 53999 in access.ports() and setup_with_access.usable


def free_port() -> int:
    with socket.socket() as sock:
        sock.bind(("127.0.0.1", 0))
        return int(sock.getsockname()[1])


@contextmanager
def running_fake(folder: Path) -> Iterator[int]:
    """The fake llama-server of this folder's tests, started by the test itself on an ephemeral port and stopped by its pid."""
    port = free_port()
    process = subprocess.Popen([fake_llama_server(folder), "--port", str(port)], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    try:
        end = time.monotonic() + 20
        while time.monotonic() < end:
            try:
                LOCAL.open(f"http://127.0.0.1:{port}/health").read()
                break
            except OSError:
                time.sleep(0.05)
        yield port
    finally:
        process.terminate()
        process.wait(10)


def test_embedding_url_reaches_an_already_running_server_end_to_end(tmp_path: Path) -> None:
    """Indexing and the question both go to the url; every vector the fake serves is the same, so every message is a tie and the order is (conv, ts, id)."""
    with running_fake(tmp_path) as port:
        got = setup(tmp_path, url=f"http://127.0.0.1:{port}")
        assert isinstance(got.make_embedder(), LlamaEmbedder)
        with rig(tmp_path / "rig", on=True, make=got.make_embedder) as r:
            r.put_chat("c1", [("user", "alpha beta"), ("assistant", "gamma delta")])
            r.settle()
            assert r.idx.status()["embedded_messages"] == 2 and r.idx.status()["model"] == "ready"
            items = r.json("/api/search/messages?q=alpha")["items"]
    assert [i["id"] for i in items] == ["c1-0", "c1-1"]  # c1-1 has no word of the question: it came by meaning
    assert items[0]["score"] == round(1 / 61 + 1 / 61, 6) and items[1]["score"] == round(1 / 62, 6)


def test_embedding_model_starts_the_process_on_demand_and_registers_its_port(tmp_path: Path) -> None:
    folder = tmp_path / "bin"
    folder.mkdir()
    path = model_file(tmp_path)
    ports: list[int] = []
    got = embedding_setup(str(path), None, IDLE_SECONDS, fake_llama_server(folder), tmp_path / "logs", tmp_path, expected_sha=MODEL_SHA, log=lambda line: None, on_port=ports.append)
    (tmp_path / "logs").mkdir()
    embedder = got.make_embedder()
    assert isinstance(embedder, LlamaEmbedder)
    try:
        assert embedder.state() == "starting"  # nothing runs until a document or a question needs it
        assert len(embedder.embed(["alpha"])) == 1
        assert len(ports) == 1 and ports[0] not in (8123, 8124, 6026, 8888)
    finally:
        embedder.close()


def test_an_embedding_url_on_the_stores_own_or_the_chat_models_port_is_refused(tmp_path: Path) -> None:
    for port in (53998, 54003):  # the store's own port and the chat model's (server.py builds the set)
        lines: list[str] = []
        got = embedding_setup(None, f"http://127.0.0.1:{port}", IDLE_SECONDS, "llama-server", tmp_path / "logs", tmp_path, log=lines.append, own_ports=frozenset({53998, 54003}))
        assert not got.usable and got.make_embedder() is None
        assert lines == ["chatstore: hybrid search is off for this run (the embedding url is one of Margin's own ports); words only"]
    assert embedding_setup(None, "http://127.0.0.1:54001", IDLE_SECONDS, "llama-server", tmp_path / "logs", tmp_path, log=lambda line: None, own_ports=frozenset({54002})).usable
