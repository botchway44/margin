"""C-119: a model that is ALIVE (/health ok) but cannot answer must not look healthy. One probe, four states."""

import json
import threading
import urllib.request
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

from chatstore.agent_run import AgentRunner
from chatstore.catchup import plain_reason
from chatstore.db import Store
from chatstore.model_gate import ModelGate
from chatstore.model_health import PROBE_GAP_SECONDS
from chatstore.server import make_server
from test_schedule import FakeBrowser, FakeSandbox

COMPUTE_ERROR = {"error": {"code": 500, "message": "Compute error.", "type": "server_error"}}


class Clock:
    def __init__(self) -> None:
        self.t = 1000.0

    def __call__(self) -> float:
        return self.t


class FakeLlama(ThreadingHTTPServer):
    """llama-server's shape: /health, /slots, and a completion that can fail with HTTP 500 'Compute error'."""

    def __init__(self) -> None:
        outer = self

        class Handler(BaseHTTPRequestHandler):
            def _json(h, status: int, body: object) -> None:  # noqa: N805
                data = json.dumps(body).encode()
                h.send_response(status)
                h.send_header("content-type", "application/json")
                h.send_header("content-length", str(len(data)))
                h.end_headers()
                h.wfile.write(data)

            def do_GET(h) -> None:  # noqa: N805
                if h.path == "/health":
                    return h._json(outer.health_status, {"status": "ok"} if outer.health_status == 200 else {"error": {"message": "Loading model"}})
                if h.path == "/slots":
                    return h._json(200, [{"id": 0, "is_processing": outer.processing}])
                h._json(404, {})

            def do_POST(h) -> None:  # noqa: N805
                body = json.loads(h.rfile.read(int(h.headers["content-length"])))
                outer.completions.append(body)
                if outer.fail:
                    return h._json(500, COMPUTE_ERROR)
                if body.get("stream"):
                    h.send_response(200)
                    h.send_header("content-type", "text/event-stream")
                    h.end_headers()
                    h.wfile.write(b"data: " + json.dumps({"choices": [{"delta": {"content": "hi"}}]}).encode() + b"\n\ndata: [DONE]\n\n")
                    return
                h._json(200, {"choices": [{"message": {"role": "assistant", "content": "h"}}]})

            def log_message(h, *a) -> None:  # noqa: N805
                pass

        super().__init__(("127.0.0.1", 0), Handler)
        self.health_status = 200
        self.fail = False
        self.processing = False
        self.completions: list[dict] = []
        threading.Thread(target=self.serve_forever, daemon=True).start()

    @property
    def url(self) -> str:
        return f"http://127.0.0.1:{self.server_port}"


def make(model: FakeLlama) -> tuple[ModelGate, Clock]:
    clock = Clock()
    return ModelGate(model.url, clock=clock, idle_seconds=20), clock


def test_alive_and_answering_is_ok_and_the_probe_is_tiny():
    model = FakeLlama()
    gate, _ = make(model)
    assert gate.health.check()["state"] == "ok"
    assert len(model.completions) == 1
    assert 1 <= model.completions[0]["max_tokens"] <= 4


def test_alive_but_every_completion_fails_is_failing_with_the_servers_words():
    model = FakeLlama()
    model.fail = True
    gate, _ = make(model)
    result = gate.health.check()
    assert result["state"] == "failing"
    assert "Compute error" in result["error"]


def test_not_reachable_is_down_and_loading_is_loading():
    gate = ModelGate("http://127.0.0.1:9")
    assert gate.health.check()["state"] == "down"
    model = FakeLlama()
    model.health_status = 503
    gate2, _ = make(model)
    assert gate2.health.check()["state"] == "loading"
    assert model.completions == []  # no completion against a model that is still loading


def test_the_probe_is_rate_limited_to_once_per_30_seconds():
    model = FakeLlama()
    gate, clock = make(model)
    gate.health.check()
    clock.t += PROBE_GAP_SECONDS - 1
    gate.health.check()
    assert len(model.completions) == 1
    clock.t += 2
    gate.health.check()
    assert len(model.completions) == 2


def test_a_busy_slot_is_ok_and_never_competes_with_the_running_request():
    model = FakeLlama()
    model.processing = True
    gate, _ = make(model)
    assert gate.health.check()["state"] == "ok"
    assert model.completions == []


def test_no_probe_while_the_person_is_chatting():
    model = FakeLlama()
    gate, _ = make(model)
    gate.interactive()
    assert gate.health.check()["state"] == "ok"
    assert model.completions == []


def test_it_recovers_when_the_model_answers_again():
    model = FakeLlama()
    model.fail = True
    gate, clock = make(model)
    assert gate.health.check()["state"] == "failing"
    model.fail = False
    clock.t += PROBE_GAP_SECONDS + 1
    assert gate.health.check()["state"] == "ok"


def test_a_real_request_that_failed_makes_it_failing_at_once_without_a_probe():
    model = FakeLlama()
    gate, _ = make(model)
    assert gate.health.check()["state"] == "ok"
    model.fail = True
    try:
        gate.chat({"messages": []}, timeout=5)
    except Exception:  # noqa: BLE001
        pass
    before = len(model.completions)
    result = gate.health.check()
    assert result["state"] == "failing" and "Compute error" in result["error"]
    assert len(model.completions) == before  # no new probe was needed


def test_a_later_good_real_request_clears_it():
    model = FakeLlama()
    gate, _ = make(model)
    gate.health.note_failure("HTTP 500: Compute error.")
    assert gate.health.check()["state"] == "failing"
    gate.chat({"messages": []}, timeout=5)
    assert gate.health.check()["state"] == "ok"


def test_down_forgets_an_old_failure_so_a_restart_shows_ok():
    model = FakeLlama()
    gate, clock = make(model)
    gate.health.note_failure("HTTP 500: Compute error.")
    model.health_status = 503  # restarting
    assert gate.health.check()["state"] == "loading"
    model.health_status = 200
    clock.t += PROBE_GAP_SECONDS + 1
    assert gate.health.check()["state"] == "ok"


def test_the_route_returns_the_state_and_takes_a_report_from_the_chat():
    model = FakeLlama()
    gate, _ = make(model)
    server = make_server(Store(":memory:"), 0, gate=gate)
    threading.Thread(target=server.serve_forever, daemon=True).start()
    base = f"http://127.0.0.1:{server.server_port}"
    with urllib.request.urlopen(f"{base}/api/model/health", timeout=5) as response:
        assert json.load(response)["state"] == "ok"
    report = urllib.request.Request(f"{base}/api/model/health/report", json.dumps({"ok": False, "error": "Compute error"}).encode(), {"content-type": "application/json"}, method="POST")
    with urllib.request.urlopen(report, timeout=5) as response:
        assert json.load(response)["state"] == "failing"
    server.shutdown()


def test_a_job_step_against_a_failing_model_says_failing_not_not_running():
    model = FakeLlama()
    model.fail = True
    gate, _ = make(model)
    result = AgentRunner(model.url, FakeSandbox(), FakeBrowser(), gate=gate)({"name": "job", "prompt": "p"}, lambda: False)
    assert result.status in ("error", "busy")
    assert "Compute error" in result.error
    assert plain_reason(result.status, result.error) == "The chat model is running but failing. Restart it from Systems."
    assert gate.health.check()["state"] == "failing"


def test_plain_reason_tells_down_failing_and_busy_apart():
    assert plain_reason("busy", "the chat model did not answer (Connection refused)") == "The chat model is not running."
    assert plain_reason("busy", "the chat model is failing (HTTP 500: Compute error.)") == "The chat model is running but failing. Restart it from Systems."
    assert plain_reason("error", "the chat model is failing (HTTP 500: Compute error.)") == "The chat model is running but failing. Restart it from Systems."
    assert plain_reason("busy", "") == "The model was busy with your chat."


def test_a_change_of_state_writes_one_line_to_the_model_health_log_with_a_failure_count(tmp_path):
    from chatstore import sourcelog

    sourcelog.configure(tmp_path / "logs")
    try:
        model = FakeLlama()
        model.fail = True
        gate, clock = make(model)
        gate.health.check()
        gate.health.check()  # same state again: no new line
        clock.t += PROBE_GAP_SECONDS + 1
        gate.health.check()  # a second failed probe: the count goes up, the state does not change
        model.fail = False
        clock.t += PROBE_GAP_SECONDS + 1
        gate.health.check()
        lines = (tmp_path / "logs" / "model-health.log").read_text().splitlines()
    finally:
        sourcelog.configure(None)
    assert len(lines) == 2
    assert "state.change" in lines[0] and "state=failing" in lines[0] and "Compute error" in lines[0]
    assert "state=ok" in lines[1] and "failures=2" in lines[1]


def test_recheck_ignores_the_cached_answer() -> None:
    """C-172: a retry try must look fresh, not read the 30 s cache."""
    llama, clock = FakeLlama(), Clock()
    gate = ModelGate(f"http://127.0.0.1:{llama.server_port}", clock=clock)
    try:
        llama.fail = True
        assert gate.health.check()["state"] == "failing"
        llama.fail = False
        clock.t += 1
        assert gate.health.check()["state"] == "failing"  # still cached
        assert gate.health.recheck()["state"] == "ok"
    finally:
        llama.shutdown()
