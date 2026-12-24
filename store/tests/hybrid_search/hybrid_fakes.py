"""Test doubles for hybrid search (C-445): a fake embedder with fixed vectors, a fake clock, and a fake llama-server script. No model ever runs."""

from __future__ import annotations

import hashlib
import json
import socketserver
import stat
import sys
import threading
import urllib.request
from array import array
from collections.abc import Iterator, Mapping
from contextlib import contextmanager
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

from chatstore.hybrid_embedder import EmbeddingUnavailable
from chatstore.hybrid_vectors import normalise

# talks to the test servers on 127.0.0.1 whatever http_proxy and no_proxy say in the environment
LOCAL = urllib.request.build_opener(urllib.request.ProxyHandler({}))


class QuickThreadingHTTPServer(ThreadingHTTPServer):
    """`http.server` calls `socket.getfqdn(host)` while it binds, a reverse lookup that can hang for tens of seconds on a CI runner whose resolver is slow (the macOS runner: the
    fake llama-server below was alive but not yet listening when the 30 s start limit ran out). Every server in these tests skips the lookup, so start time never depends on DNS."""

    def server_bind(self) -> None:
        socketserver.TCPServer.server_bind(self)
        self.server_name, self.server_port = "127.0.0.1", self.server_address[1]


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
import socketserver
from http.server import BaseHTTPRequestHandler, HTTPServer
class Quick(HTTPServer):
    def server_bind(self):  # no socket.getfqdn(): a slow reverse lookup must not delay the listen (see hybrid_fakes.QuickThreadingHTTPServer)
        socketserver.TCPServer.server_bind(self)
        self.server_name, self.server_port = "127.0.0.1", self.server_address[1]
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
Quick(("127.0.0.1", port), H).serve_forever()
'''


def fake_llama_server(folder: Path, mode: str = "ok") -> str:
    script = folder / f"fake-llama-server-{mode}"
    script.write_text(SERVER.format(python=sys.executable, mode=mode))
    script.chmod(script.stat().st_mode | stat.S_IEXEC)
    return str(script)


class TokenCapServer:
    """An in-process /v1/embeddings that behaves like llama-server with a 512-token slot: a token is a non-space character (the WordPiece upper bound) and two more for [CLS]/[SEP].
    If ANY input of a request is over `cap`, the WHOLE request is refused with the status and body recorded from the real server (build 12774, `-c 8192` on a 512-token model).
    `requests` holds the number of inputs of every request."""

    def __init__(self, cap: int = 512, status: int = 400, other_400: str = "") -> None:
        self.cap, self.status, self.other_400, self.requests = cap, status, other_400, []  # other_400: "invalid" (a JSON 400 that is not about length) or "text" (a 400 whose body is not JSON)
        self.inputs: list[str] = []
        self._server = QuickThreadingHTTPServer(("127.0.0.1", 0), self._handler())
        self.url = f"http://127.0.0.1:{self._server.server_port}"
        threading.Thread(target=self._server.serve_forever, daemon=True).start()

    def _handler(self) -> type[BaseHTTPRequestHandler]:
        outer = self

        class Handler(BaseHTTPRequestHandler):
            def do_POST(self) -> None:
                texts = json.loads(self.rfile.read(int(self.headers["content-length"])))["input"]
                outer.requests.append(len(texts))
                over = [len("".join(t.split())) + 2 for t in texts if len("".join(t.split())) + 2 > outer.cap]
                if outer.status != 400:
                    code, body = outer.status, {"error": "boom"}
                elif over:
                    message = f"input ({over[0]} tokens) is larger than the max context size ({outer.cap} tokens). skipping"
                    code, body = 400, {"error": {"code": 400, "message": message, "type": "exceed_context_size_error", "n_prompt_tokens": over[0], "n_ctx": outer.cap}}
                else:
                    outer.inputs.extend(texts)
                    code, body = 200, {"data": [{"index": i, "embedding": digest_vector(t)} for i, t in enumerate(texts)]}
                data = json.dumps(body).encode()
                if outer.other_400 == "invalid":
                    code, data = 400, json.dumps({"error": {"code": 400, "type": "invalid_request_error", "message": "the request is not valid"}}).encode()
                elif outer.other_400 == "text":
                    code, data = 400, b"Bad Request"
                self.send_response(code)
                self.send_header("content-length", str(len(data)))
                self.end_headers()
                self.wfile.write(data)

            def log_message(self, *args: object) -> None:
                pass

        return Handler

    @contextmanager
    def use(self, start: bool = True) -> Iterator[str]:
        yield self.url

    def check(self) -> None:
        pass

    ready = True

    def warm(self) -> None:
        pass

    def close(self) -> None:
        self._server.shutdown()
        self._server.server_close()


def digest_vector(text: str) -> list[float]:
    """384 numbers made from the text: the same text always gives the same vector."""
    seed = hashlib.sha256(text.encode()).digest()
    return [seed[i % 32] / 255.0 + 0.01 for i in range(384)]
