"""Test doubles for hybrid search (C-445): a fake embedder with fixed vectors, a fake clock, and a fake llama-server script. No model ever runs."""

from __future__ import annotations

import stat
import sys
from array import array
from collections.abc import Mapping
from pathlib import Path

from chatstore.hybrid_embedder import EmbeddingUnavailable
from chatstore.hybrid_vectors import normalise


class FakeEmbedder:
    """Fixed vectors by exact text. `fail` makes every call unavailable."""

    def __init__(self, vectors: Mapping[str, tuple[float, ...]], fail: str = "") -> None:
        self.vectors, self.fail = dict(vectors), fail
        self.calls = 0

    def embed(self, texts: list[str]) -> list[array[float]]:
        self.calls += 1
        if self.fail:
            raise EmbeddingUnavailable(self.fail)
        return [normalise(self.vectors[t]) for t in texts]

    def embed_query(self, text: str) -> array[float]:
        return self.embed([text])[0]


class FakeClock:
    def __init__(self) -> None:
        self.now = 1000.0

    def __call__(self) -> float:
        return self.now

    def advance(self, seconds: float) -> None:
        self.now += seconds


SERVER = '''#!{python}
import sys, json, time
from http.server import BaseHTTPRequestHandler, HTTPServer
port = int(sys.argv[sys.argv.index("--port") + 1])
MODE = "{mode}"
if MODE == "slow": time.sleep(3)  # loading the model: nothing listens yet
class H(BaseHTTPRequestHandler):
    def _send(self, code, body):
        data = json.dumps(body).encode()
        self.send_response(code); self.send_header("content-length", str(len(data))); self.end_headers(); self.wfile.write(data)
    def do_GET(self): self._send(200, {{"status": "ok"}})
    def do_POST(self):
        n = json.loads(self.rfile.read(int(self.headers["content-length"])))["input"]
        if MODE == "error": return self._send(500, {{"error": "boom"}})
        vec = [1.0] + [0.0] * 383
        self._send(200, {{"data": [{{"index": i, "embedding": vec}} for i in range(len(n))]}})
    def log_message(self, *a): pass
HTTPServer(("127.0.0.1", port), H).serve_forever()
'''


def fake_llama_server(folder: Path, mode: str = "ok") -> str:
    script = folder / f"fake-llama-server-{mode}"
    script.write_text(SERVER.format(python=sys.executable, mode=mode))
    script.chmod(script.stat().st_mode | stat.S_IEXEC)
    return str(script)
