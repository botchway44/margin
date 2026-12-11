"""Debug test to understand the CI failure."""

import stat
import sys
import threading
import time
from pathlib import Path

import pytest

from chatstore.ondemand import OnDemandServer

FAKE = '''#!{python}
import sys, json
from http.server import BaseHTTPRequestHandler, HTTPServer
port = int(sys.argv[sys.argv.index("--port") + 1])
class H(BaseHTTPRequestHandler):
    def _send(self, body):
        data = json.dumps(body).encode()
        self.send_response(200); self.send_header("content-length", str(len(data))); self.end_headers(); self.wfile.write(data)
    def do_GET(self): self._send({{"status": "ok"}})
    def do_POST(self):
        self.rfile.read(int(self.headers["content-length"]))
        self._send({{"model": "fake.gguf", "usage": {{"prompt_tokens": 7}}, "choices": [{{"message": {{"content": "Fake summary."}}, "finish_reason": "stop"}}]}})
    def log_message(self, *a): pass
HTTPServer(("127.0.0.1", port), H).serve_forever()
'''


@pytest.fixture
def fake(tmp_path: Path):
    script = tmp_path / "fake-llama-server"
    script.write_text(FAKE.format(python=sys.executable))
    script.chmod(script.stat().st_mode | stat.S_IEXEC)
    model = tmp_path / "model.gguf"
    model.write_bytes(b"x")
    return str(script), str(model)


def test_debug_overlapping_uses(tmp_path: Path, fake):
    """Debug version of the failing test to see what's happening."""
    server = OnDemandServer(fake[0], fake[1], start_timeout=10, pid_path=tmp_path / "pid")
    inside = threading.Event()
    errors = []

    def use():
        try:
            print(f"Thread starting use() at {time.time()}", flush=True)
            with server.use() as url:
                print(f"Thread got url {url} at {time.time()}", flush=True)
                inside.set()
                time.sleep(2)
        except Exception as e:
            errors.append(e)
            print(f"Thread error: {e}", flush=True)
            import traceback
            traceback.print_exc()
            inside.set()  # Set it so we don't wait forever

    thread = threading.Thread(target=use, daemon=True)
    thread.start()

    print(f"Main thread waiting for inside event at {time.time()}", flush=True)
    reached = inside.wait(timeout=15)
    print(f"Main thread: inside.wait returned {reached} at {time.time()}", flush=True)

    if errors:
        print(f"Errors: {errors}", flush=True)
        raise errors[0]

    assert reached, "Thread never reached inside"
    thread.join(timeout=5)
    server.close()
