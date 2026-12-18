"""The shared OnDemandServer's health check ignores proxy variables, and a failed embedding start backs off (C-445 review 2, item 4)."""

from __future__ import annotations

import http.server
import subprocess
import sys
import threading
import time
from collections.abc import Iterator
from contextlib import contextmanager
from pathlib import Path

import pytest
from hybrid_fakes import FakeClock, fake_llama_server

from chatstore.hybrid_config import EmbeddingConfig
from chatstore.hybrid_embedder import EmbeddingUnavailable
from chatstore.hybrid_server import BACKOFF, ManagedServer


@contextmanager
def recording_proxy() -> Iterator[tuple[int, list[str]]]:
    seen: list[str] = []

    class Proxy(http.server.BaseHTTPRequestHandler):
        def do_GET(self) -> None:
            seen.append(self.path)
            self.send_response(502)
            self.send_header("content-length", "0")
            self.end_headers()

        def log_message(self, *a: object) -> None:
            return None

    server = http.server.ThreadingHTTPServer(("127.0.0.1", 0), Proxy)
    threading.Thread(target=server.serve_forever, daemon=True).start()
    try:
        yield server.server_port, seen
    finally:
        server.shutdown()
        server.server_close()


def test_the_health_check_does_not_go_through_a_proxy(tmp_path: Path) -> None:
    """A SUBPROCESS with http_proxy set to a recording proxy starts the fake server through OnDemandServer: it must come up and the proxy must see nothing."""
    binary = fake_llama_server(tmp_path)
    model = tmp_path / "m.gguf"
    model.write_bytes(b"x")
    code = (
        "from chatstore.ondemand import OnDemandServer\n"
        f"s = OnDemandServer({binary!r}, {str(model)!r}, 600, 20, extra_args=())\n"
        "try:\n    with s.use() as url: print('up', url.startswith('http://127.0.0.1:'))\n"
        "finally:\n    s.close()\n"
    )
    with recording_proxy() as (proxy_port, seen):
        env = {"PATH": "/usr/bin:/bin"}
        for name in ("http_proxy", "HTTP_PROXY", "all_proxy", "ALL_PROXY"):
            env[name] = f"http://127.0.0.1:{proxy_port}"
        done = subprocess.run([sys.executable, "-I", "-c", code], capture_output=True, text=True, env=env, cwd=tmp_path, timeout=120, check=False)
    assert done.stdout.strip() == "up True", done.stderr[-400:]
    assert seen == []


def test_a_failed_start_backs_off_instead_of_retrying_on_every_query(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    model = tmp_path / "m.gguf"
    model.write_bytes(b"x")
    clock = FakeClock()
    managed = ManagedServer(EmbeddingConfig(llama_server=str(tmp_path / "no-such-binary"), model_path=model), clock=clock)
    starts: list[int] = []
    real = managed.server.use

    def counted(start: bool = True):
        starts.append(1)
        return real(start=start)

    monkeypatch.setattr(managed.server, "use", counted)

    def settle() -> None:
        end = time.monotonic() + 30
        while managed._warming and time.monotonic() < end:
            time.sleep(0.01)

    managed.warm()
    settle()
    assert len(starts) == 1
    for _ in range(3):  # the reason is reported on EVERY check during the back-off, not once
        with pytest.raises(EmbeddingUnavailable, match="could not start"):
            managed.check()
    managed.warm()
    settle()
    assert len(starts) == 1  # no new attempt inside the back-off
    clock.advance(BACKOFF + 1)
    managed.check()  # the back-off is over: no failure is held
    managed.warm()
    settle()
    assert len(starts) == 2
