import json
import threading
import time
from http.server import BaseHTTPRequestHandler, HTTPServer
from pathlib import Path

from chatstore import runlog, traces


class Fake:
    def __init__(self) -> None:
        self.bodies: list[dict] = []
        outer = self

        class H(BaseHTTPRequestHandler):
            def do_POST(self) -> None:  # noqa: N802
                assert self.path == "/v1/traces" and self.headers["content-type"] == "application/json"
                outer.bodies.append(json.loads(self.rfile.read(int(self.headers["content-length"]))))
                self.send_response(200)
                self.end_headers()
                self.wfile.write(b"{}")

            def log_message(self, *a: object) -> None:
                pass

        self.server = HTTPServer(("127.0.0.1", 0), H)
        threading.Thread(target=self.server.serve_forever, daemon=True).start()
        self.url = f"http://127.0.0.1:{self.server.server_port}"

    def spans(self) -> list[dict]:
        return [s for b in self.bodies for rs in b["resourceSpans"] for ss in rs["scopeSpans"] for s in ss["spans"]]


def wait(check, seconds: float = 5.0) -> bool:
    end = time.time() + seconds
    while time.time() < end:
        if check():
            return True
        time.sleep(0.05)
    return False


def attr(span: dict, key: str) -> dict:
    return next(a["value"] for a in span["attributes"] if a["key"] == key)


def test_a_run_log_event_becomes_a_span_with_the_conversation_as_session(tmp_path: Path):
    fake = Fake()
    traces.configure(fake.url)
    try:
        runlog.append(tmp_path, "compaction.done", "conv-9", {"before": 100, "after": 40})
        assert wait(lambda: len(fake.spans()) == 1)
        span = fake.spans()[0]
        assert span["name"] == "compaction.done"
        assert attr(span, "session.id") == {"stringValue": "conv-9"}
        assert attr(span, "event.before") == {"intValue": "100"}
        assert attr(span, "openinference.span.kind") == {"stringValue": "CHAIN"}
        project = fake.bodies[0]["resourceSpans"][0]["resource"]["attributes"]
        assert {"key": "openinference.project.name", "value": {"stringValue": "llama-ui-lab"}} in project
    finally:
        traces.configure(None)


def test_a_job_run_is_one_span_with_a_child_per_tool_step():
    fake = Fake()
    traces.configure(fake.url)
    try:
        traces.emit_job_run({"id": "j1", "name": "Watch"}, {"started": 1000.0, "finished": 1010.0, "status": "ok", "trigger": "manual", "answer": "done",
                                                            "steps": [{"tool": "browser_open", "args": "{}", "ok": True, "result": "x"}, {"tool": "sandbox_run", "ok": False, "result": "boom"}]})
        assert wait(lambda: len(fake.spans()) == 3)
        root = next(s for s in fake.spans() if "parentSpanId" not in s)
        kids = [s for s in fake.spans() if s.get("parentSpanId") == root["spanId"]]
        assert [k["name"] for k in kids] == ["browser_open", "sandbox_run"]
        assert {k["traceId"] for k in kids} == {root["traceId"]}
        assert [k["status"]["code"] for k in kids] == [1, 2]
        assert attr(kids[0], "openinference.span.kind") == {"stringValue": "TOOL"}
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
