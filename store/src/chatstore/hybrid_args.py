"""The store's arguments for the meaning-search model, and the check of the model file before anything trusts it (C-445 S4, plan 2.4).

`--embedding-model <gguf>` is the model file, `--embedding-url <url>` an already-running embedding server (tests, the benchmark's fake, the parity test) and `--embedding-idle` the
seconds before the model process stops. Whether hybrid search is ON is not decided here: `MARGIN_SEARCH=fts|hybrid` overrides the pref `Margin.hybridSearch` (hybrid_config.py).

The stamp and the config are built from the file actually checked: its real sha256 is compared with the one the product expects BEFORE it is trusted. A file that does not match,
or a url that is not a loopback address, turns hybrid search off for that run with ONE log line (no path in it): the word search answers alone, nothing is embedded, no process starts.
A model that is simply not there yet (not downloaded) is not an error: no embedder is made, so the stored stamp and the vectors are left alone.
"""

from __future__ import annotations

import argparse
import sys
from collections.abc import Callable, Mapping
from dataclasses import dataclass, replace
from pathlib import Path
from urllib.parse import urlsplit

from .hybrid_config import IDLE_SECONDS, SEARCH_ENV, EmbeddingConfig
from .hybrid_embedder import EmbeddingUnavailable, LlamaEmbedder
from .hybrid_server import FixedServer, build_embedder, file_sha256
from .hybrid_stamp import IndexStamp

# bge-small-en-v1.5, Q8_0 (CompendiumLabs/bge-small-en-v1.5-gguf, MIT). The download slice (S5) fetches this file and checks the same sha256.
EXPECTED_SHA256 = "ec38e8da142596baa913124ae50550de284b6916bf59577ef2f0cb9660c2f514"
LOG_NAME = "embedding-model.log"
PID_NAME = "embedding-model.pid"


def add_arguments(parser: argparse.ArgumentParser) -> None:
    parser.add_argument("--embedding-model", default=None, help="the GGUF of the small model that searches by meaning too (CPU only): started when hybrid search needs it, stopped when idle")
    parser.add_argument("--embedding-url", default=None, help="an already-running embedding server on this Mac, e.g. http://127.0.0.1:8130 (tests and the benchmark)")
    parser.add_argument("--embedding-idle", type=float, default=IDLE_SECONDS, help="seconds to keep the embedding model after its last use")


def stderr_line(line: str) -> None:
    print(line, file=sys.stderr)


@dataclass(frozen=True)
class EmbeddingSetup:
    config: EmbeddingConfig
    stamp: IndexStamp
    usable: bool  # False: hybrid search is off for this run (the file or the url was refused)
    reason: str
    on_port: Callable[[int], None] | None = None

    def env(self, base: Mapping[str, str]) -> Mapping[str, str] | None:
        """The environment the indexer must read: None (the process's own) normally; with `MARGIN_SEARCH=fts` forced when the run is off, whatever the pref or the caller says."""
        return None if self.usable else {**base, SEARCH_ENV: "fts"}

    def make_embedder(self) -> LlamaEmbedder | None:
        """None when there is nothing to run (the run is off, or no model or url was given, or the file is not there yet)."""
        if not self.usable:
            return None
        if not self.config.url and (self.config.model_path is None or not self.config.model_path.is_file()):
            return None
        return build_embedder(True, self.config, self.on_port)


def _refuse(config: EmbeddingConfig, reason: str, log: Callable[[str], None]) -> EmbeddingSetup:
    log(f"chatstore: hybrid search is off for this run ({reason}); words only")
    return EmbeddingSetup(config, IndexStamp("none", ""), False, reason)


def embedding_setup(
    model: str | None,
    url: str | None,
    idle: float,
    llama_server: str,
    log_dir: Path,
    data_dir: Path,
    expected_sha: str | None = None,
    log: Callable[[str], None] = stderr_line,
    on_port: Callable[[int], None] | None = None,
) -> EmbeddingSetup:
    """`on_port` is told the port of a url that is already running now, and the port of a model process when it starts (LocalAccess: the shell and the browsers are refused it)."""
    path = Path(model) if model else None
    config = EmbeddingConfig(llama_server=llama_server, model_path=path, url=(url or "").rstrip("/"), idle_seconds=idle, log_path=log_dir / LOG_NAME, pid_path=data_dir / PID_NAME)
    if config.url:
        try:
            FixedServer(config.url)  # loopback, a port, and not one of Margin's own
        except EmbeddingUnavailable as error:
            return _refuse(config, str(error).split(":")[0], log)
        port = urlsplit(config.url).port
        if port is not None and on_port is not None:
            on_port(port)
        return EmbeddingSetup(config, IndexStamp("url", ""), True, "", on_port)
    if path is None or not path.is_file():
        return EmbeddingSetup(config, IndexStamp("none", ""), True, "", on_port)
    real = file_sha256(path)
    if real != (expected_sha or EXPECTED_SHA256):
        return _refuse(config, "the embedding model file does not match its checksum", log)
    config = replace(config, model_sha256=real)
    return EmbeddingSetup(config, IndexStamp(path.name, real), True, "", on_port)
