"""A local stand-in for Hugging Face: serves named byte strings over http on 127.0.0.1 with Range support, for the download tests and the real run.

Options per file name: `pace` (seconds slept after each 64 KB block, so a pause can land mid-file), `drop_after` (close the connection after that many body bytes),
`corrupt` (same length, wrong bytes), `missing` (404), `hold(name, after)` (once `after` body bytes are sent the body waits until the returned event is set, so a test can hold an item in "downloading" for as long as it needs). `requests` lists (name, first byte asked for) in order.
"""

from __future__ import annotations

import hashlib
import http.server
import socketserver
import threading
from pathlib import Path

BLOCK = 1 << 16


class QuickServer(http.server.ThreadingHTTPServer):
    """No `socket.getfqdn` while binding: that reverse lookup can hang for tens of seconds on the macOS CI runner (see hybrid_search/hybrid_fakes.py)."""

    def server_bind(self) -> None:
        socketserver.TCPServer.server_bind(self)
        self.server_name, self.server_port = "127.0.0.1", self.server_address[1]


class FakeHF:
    def __init__(self, files: dict[str, bytes], pace: float = 0.0) -> None:
        self.files = files
        self.pace = pace
        self.drop_after: dict[str, int] = {}
        self.corrupt: set[str] = set()
        self.missing: set[str] = set()
        self.holds: dict[str, tuple[int, threading.Event]] = {}
        self.requests: list[tuple[str, int]] = []
        self.lock = threading.Lock()
        outer = self

        class Handler(http.server.BaseHTTPRequestHandler):
            protocol_version = "HTTP/1.1"

            def do_GET(self) -> None:  # noqa: N802 (http.server's name)
                name = self.path.lstrip("/").split("?")[0]
                if name in outer.missing or name not in outer.files:
                    self.send_response(404)
                    self.send_header("content-length", "0")
                    self.end_headers()
                    return
                data = outer.files[name]
                if name in outer.corrupt:
                    data = bytes((b ^ 0xFF) for b in data)
                start = 0
                rng = self.headers.get("Range")
                if rng and rng.startswith("bytes="):
                    start = int(rng[6:].split("-")[0])
                with outer.lock:
                    outer.requests.append((name, start))
                body = data[start:]
                self.send_response(206 if rng else 200)
                if rng:
                    self.send_header("content-range", f"bytes {start}-{len(data) - 1}/{len(data)}")
                self.send_header("content-length", str(len(body)))
                self.end_headers()
                limit = outer.drop_after.get(name)
                sent = 0
                try:
                    for at in range(0, len(body), BLOCK):
                        block = body[at : at + BLOCK]
                        if limit is not None and sent + len(block) > limit:
                            self.wfile.write(block[: limit - sent])
                            self.wfile.flush()
                            self.close_connection = True
                            return
                        self.wfile.write(block)
                        sent += len(block)
                        hold = outer.holds.get(name)
                        if hold is not None and sent >= hold[0] and not hold[1].wait(30):
                            self.close_connection = True
                            return
                        if outer.pace:
                            threading.Event().wait(outer.pace)
                except (BrokenPipeError, ConnectionResetError):
                    self.close_connection = True

            def log_message(self, format: str, *args: object) -> None:
                return

        self.server = QuickServer(("127.0.0.1", 0), Handler)
        self.base = f"http://127.0.0.1:{self.server.server_address[1]}"
        threading.Thread(target=self.server.serve_forever, daemon=True).start()

    def hold(self, name: str, after: int) -> threading.Event:
        """Make downloads of `name` wait, once `after` bytes of the body are sent, until the returned event is set (set it to let them run)."""
        gate = threading.Event()
        self.holds[name] = (after, gate)
        return gate

    def stop(self) -> None:
        self.server.shutdown()
        self.server.server_close()

    def asked_for(self, name: str) -> list[int]:
        with self.lock:
            return [start for n, start in self.requests if n == name]


def sha(data: bytes) -> str:
    return hashlib.sha256(data).hexdigest()


def blob(seed: int, size: int) -> bytes:
    """Deterministic, non-repeating-looking bytes that start with the four GGUF magic bytes, like a real model file."""
    out = bytearray()
    block = hashlib.sha256(str(seed).encode()).digest()
    while len(out) < size:
        block = hashlib.sha256(block).digest()
        out += block
    return b"GGUF" + bytes(out[: size - 4])


def write_catalog(path: Path, entries: list[dict[str, object]]) -> None:
    import json

    path.write_text(json.dumps({"comment": "test", "entries": entries}))
