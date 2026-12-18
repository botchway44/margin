"""Fake model and request helpers moved out of test_summarize_background.py."""

import http.client
import json
import threading
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

ASK = {"messages": [{"role": "user", "content": "hi"}], "prompt": "Summarize."}


class SlowModel:
    """A stand-in for llama-server that streams its answer slowly and notices when the caller hangs up."""

    def __init__(self, pieces: int = 40, pause: float = 0.1) -> None:
        self.pieces, self.pause = pieces, pause
        self.started = threading.Event()
        self.closed_at: float | None = None
        self.calls = 0
        outer = self

        class Handler(BaseHTTPRequestHandler):
            def do_POST(self) -> None:
                self.rfile.read(int(self.headers["content-length"]))
                outer.calls += 1
                pieces = outer.pieces  # read before `started` is set: the test changes `pieces` for the next call once this one has started
                outer.started.set()
                self.send_response(200)
                self.send_header("content-type", "text/event-stream")
                self.end_headers()
                try:
                    for i in range(pieces):
                        chunk = {
                            "model": "gemma.gguf",
                            "choices": [
                                {"delta": {"content": f"w{i} "}, "finish_reason": None}
                            ],
                        }
                        self.wfile.write(f"data: {json.dumps(chunk)}\n\n".encode())
                        self.wfile.flush()
                        time.sleep(outer.pause)
                    last = {
                        "model": "gemma.gguf",
                        "choices": [{"delta": {}, "finish_reason": "stop"}],
                        "usage": {"prompt_tokens": 7},
                    }
                    self.wfile.write(
                        f"data: {json.dumps(last)}\n\ndata: [DONE]\n\n".encode()
                    )
                except (BrokenPipeError, ConnectionResetError):
                    outer.closed_at = time.monotonic()

            def log_message(self, *a: object) -> None:
                pass

        self.server = ThreadingHTTPServer(("127.0.0.1", 0), Handler)
        threading.Thread(target=self.server.serve_forever, daemon=True).start()
        self.url = f"http://127.0.0.1:{self.server.server_port}"


def token_of(server) -> str:
    conn = http.client.HTTPConnection("127.0.0.1", server.server_port, timeout=10)
    conn.request(
        "GET",
        "/api/ui-token",
        headers={"Origin": "http://app.local", "Sec-Fetch-Site": "same-origin"},
    )
    return json.loads(conn.getresponse().read())["token"]


def post(server, body: dict, token: str | None = None) -> tuple[int, dict]:
    conn = http.client.HTTPConnection("127.0.0.1", server.server_port, timeout=30)
    headers = {
        "content-type": "application/json",
        **({"x-margin-ui": token} if token else {}),
    }
    conn.request("POST", "/api/summarize", json.dumps(body), headers)
    reply = conn.getresponse()
    return reply.status, json.loads(reply.read() or b"{}")


def in_thread(call) -> tuple[threading.Thread, list]:
    out: list = []
    thread = threading.Thread(target=lambda: out.append(call()), daemon=True)
    thread.start()
    return thread, out
