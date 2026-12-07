import json
import threading
import time
from http.server import BaseHTTPRequestHandler, HTTPServer
from pathlib import Path

from chatstore import runlog, traces


def parse(data: bytes) -> list[tuple[int, int, object]]:
    """A protobuf message as (field, wire type, value) triples: enough to read back what was sent."""
    out, i = [], 0
    while i < len(data):
        key, i = varint(data, i)
        number, wire = key >> 3, key & 7
        if wire == 0:
            value, i = varint(data, i)
        elif wire == 1:
            value, i = int.from_bytes(data[i:i + 8], "little"), i + 8
        else:
            size, i = varint(data, i)
            value, i = data[i:i + size], i + size
        out.append((number, wire, value))
    return out


def varint(data: bytes, i: int) -> tuple[int, int]:
    n = shift = 0
    while True:
        b = data[i]
        i += 1
        n |= (b & 0x7F) << shift
        shift += 7
        if not b & 0x80:
            return n, i


def sub(msg: list[tuple[int, int, object]], number: int) -> list[bytes]:
    return [v for n, _, v in msg if n == number and isinstance(v, bytes)]


def decode_spans(body: bytes) -> tuple[dict[str, str], list[dict]]:
    resource_spans = parse(sub(parse(body), 1)[0])
    resource = {}
    for kv in sub(parse(sub(resource_spans, 1)[0]), 1):
        f = parse(kv)
        resource[sub(f, 1)[0].decode()] = sub(parse(sub(f, 2)[0]), 1)[0].decode()
    spans = []
    for raw in sub(parse(sub(resource_spans, 2)[0]), 2):
        f = parse(raw)
        attrs = {}
        for kv in sub(f, 9):
            g = parse(kv)
            value = parse(sub(g, 2)[0])[0]
            attrs[sub(g, 1)[0].decode()] = value[2].decode() if isinstance(value[2], bytes) else value[2]
        status = parse(sub(f, 15)[0])
        spans.append({"name": sub(f, 5)[0].decode(), "trace": sub(f, 1)[0].hex(), "id": sub(f, 2)[0].hex(),
                      "parent": sub(f, 4)[0].hex() if sub(f, 4) else None, "attrs": attrs,
                      "code": next(v for n, _, v in status if n == 3), "start": next(v for n, _, v in f if n == 7)})
    return resource, spans


class Fake:
    def __init__(self) -> None:
        self.spans: list[dict] = []
        self.resources: list[dict[str, str]] = []
        outer = self

        class H(BaseHTTPRequestHandler):
            def do_POST(self) -> None:  # noqa: N802
                assert self.path == "/v1/traces" and self.headers["content-type"] == "application/x-protobuf"
                resource, spans = decode_spans(self.rfile.read(int(self.headers["content-length"])))
                outer.resources.append(resource)
                outer.spans += spans
                self.send_response(200)
                self.end_headers()
                self.wfile.write(b"")

            def log_message(self, *a: object) -> None:
                pass

        self.server = HTTPServer(("127.0.0.1", 0), H)
        threading.Thread(target=self.server.serve_forever, daemon=True).start()
        self.url = f"http://127.0.0.1:{self.server.server_port}"


def wait(check, seconds: float = 5.0) -> bool:
    end = time.time() + seconds
    while time.time() < end:
        if check():
            return True
        time.sleep(0.05)
    return False


def test_a_run_log_event_becomes_a_span_with_the_conversation_as_session(tmp_path: Path):
    fake = Fake()
    traces.configure(fake.url)
    try:
        runlog.append(tmp_path, "compaction.done", "conv-9", {"before": 100, "after": 40})
        assert wait(lambda: len(fake.spans) == 1)
        span = fake.spans[0]
        assert span["name"] == "compaction.done"
        assert span["attrs"]["session.id"] == "conv-9" and span["attrs"]["event.before"] == 100
        assert span["attrs"]["openinference.span.kind"] == "CHAIN"
        assert fake.resources[0]["openinference.project.name"] == "llama-ui-lab"
    finally:
        traces.configure(None)


def test_a_job_run_is_one_span_with_a_child_per_tool_step():
    fake = Fake()
    traces.configure(fake.url)
    try:
        traces.emit_job_run({"id": "j1", "name": "Watch"}, {"started": 1000.0, "finished": 1010.0, "status": "ok", "trigger": "manual", "answer": "done",
                                                            "steps": [{"tool": "browser_open", "args": "{}", "ok": True, "result": "x"}, {"tool": "sandbox_run", "ok": False, "result": "boom"}]})
        assert wait(lambda: len(fake.spans) == 3)
        root = next(s for s in fake.spans if s["parent"] is None)
        kids = [s for s in fake.spans if s["parent"] == root["id"]]
        assert [k["name"] for k in kids] == ["browser_open", "sandbox_run"]
        assert {k["trace"] for k in kids} == {root["trace"]}
        assert [k["code"] for k in kids] == [1, 2]
        assert kids[0]["attrs"]["openinference.span.kind"] == "TOOL"
    finally:
        traces.configure(None)


def test_the_queue_is_bounded_and_adding_never_blocks():
    exporter = traces.Exporter("http://127.0.0.1:9", queue_size=5)
    started = time.time()
    for i in range(1000):
        exporter.add(traces.make_span("s", 1.0, 2.0, {"i": i}))
    assert time.time() - started < 1.0
    assert exporter.queue.qsize() <= 5 and exporter.dropped >= 900
    exporter.close()


def test_nothing_blocks_when_phoenix_is_down(tmp_path: Path):
    traces.configure("http://127.0.0.1:9")  # nothing listens here
    try:
        started = time.time()
        for _ in range(200):
            runlog.append(tmp_path, "tool.blocked", "c", {"a": 1})
        assert time.time() - started < 2.0
        exporter = traces._exporter
        assert exporter is not None
        assert wait(lambda: exporter.queue.qsize() == 0 and exporter.dropped > 0)
        assert exporter.sent == 0
    finally:
        traces.configure(None)


def test_off_by_default_and_empty_url_turns_it_off(tmp_path: Path):
    assert traces.configure("") is None
    runlog.append(tmp_path, "x", None, {})  # no exporter: no error
