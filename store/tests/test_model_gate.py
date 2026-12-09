"""C-113 PR 4: the person comes first. One gate for every background caller of the chat model."""

import http.client
import json
import threading
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

import pytest

from chatstore.agent_run import AgentRunner
from chatstore.db import Store
from chatstore.model_gate import IDLE_SECONDS, ModelCancelled, ModelGate, _Call
from chatstore.server import make_server
from test_schedule import FakeBrowser, FakeSandbox, call


class Clock:
    def __init__(self) -> None:
        self.t = 1000.0

    def __call__(self) -> float:
        return self.t


class StreamModel(ThreadingHTTPServer):
    """A fake llama-server that streams. `script(n)` gives the n-th reply: ('text', msg) at once, or ('hang', msg) = send a first chunk, then wait until the client goes away."""

    def __init__(self, script) -> None:
        outer = self

        class Handler(BaseHTTPRequestHandler):
            def do_GET(h) -> None:  # noqa: N805  /slots
                data = json.dumps([{"id": 0, "is_processing": outer.processing}]).encode()
                h.send_response(200)
                h.send_header("content-length", str(len(data)))
                h.end_headers()
                h.wfile.write(data)

            def do_POST(h) -> None:  # noqa: N805
                body = json.loads(h.rfile.read(int(h.headers["content-length"])))
                outer.requests.append(body)
                mode, message = script(len(outer.requests) - 1)
                h.send_response(200)
                h.send_header("content-type", "text/event-stream")
                h.end_headers()

                def send(delta) -> None:
                    h.wfile.write(b"data: " + json.dumps({"choices": [{"delta": delta}]}).encode() + b"\n\n")
                    h.wfile.flush()

                try:
                    send({"content": message.get("content", "")[:3]})
                    if mode == "hang":
                        outer.started.set()
                        for _ in range(200):  # until the client closes the stream
                            time.sleep(0.05)
                            send({"content": "."})
                        outer.finished.append("hang-ran-to-the-end")
                        return
                    send({"content": message.get("content", "")[3:]})
                    for i, tc in enumerate(message.get("tool_calls") or []):
                        args = tc["function"]["arguments"]
                        send({"tool_calls": [{"index": i, "id": tc["id"], "function": {"name": tc["function"]["name"], "arguments": args[:4]}}]})
                        send({"tool_calls": [{"index": i, "function": {"arguments": args[4:]}}]})
                    h.wfile.write(b"data: [DONE]\n\n")
                    h.wfile.flush()
                except (BrokenPipeError, ConnectionResetError, OSError):
                    outer.dropped.set()

            def log_message(h, *a) -> None:  # noqa: N805
                pass

        super().__init__(("127.0.0.1", 0), Handler)
        self.processing = False
        self.requests: list[dict] = []
        self.started = threading.Event()
        self.dropped = threading.Event()
        self.finished: list[str] = []
        threading.Thread(target=self.serve_forever, daemon=True).start()

    @property
    def url(self) -> str:
        return f"http://127.0.0.1:{self.server_port}"


def test_gate_is_free_only_when_the_person_is_idle_and_the_model_says_free():
    model, clock = StreamModel(lambda n: ("text", {"content": "x"})), Clock()
    gate = ModelGate(model.url, clock=clock)
    assert gate.is_free()
    model.processing = True
    assert not gate.is_free()
    model.processing = False
    gate.interactive()
    assert not gate.is_free()  # the person just typed
    clock.t += IDLE_SECONDS - 1
    assert not gate.is_free()
    clock.t += 2
    assert gate.is_free()


def test_one_default_for_an_unknown_model_it_is_not_free():
    gate = ModelGate("http://127.0.0.1:9")
    assert gate.slot_state() == "unknown" and not gate.is_free()


def test_chat_assembles_a_streamed_reply_with_a_tool_call():
    model = StreamModel(lambda n: ("text", {"content": "hello there", "tool_calls": [call("sandbox_run", {"command": "echo hi"})]}))
    message = ModelGate(model.url).chat({"messages": [], "stream": True}, timeout=10)
    assert message["content"] == "hello there"
    assert message["tool_calls"][0]["function"]["name"] == "sandbox_run"
    assert json.loads(message["tool_calls"][0]["function"]["arguments"]) == {"command": "echo hi"}
    assert model.requests[0]["stream"] is True


def test_interactive_closes_the_stream_in_flight_and_the_server_sees_it_go():
    model = StreamModel(lambda n: ("hang", {"content": "slow answer"}))
    gate = ModelGate(model.url)
    outcome: list[object] = []

    def run() -> None:
        try:
            outcome.append(gate.chat({"messages": []}, timeout=30))
        except ModelCancelled as error:
            outcome.append(error)

    thread = threading.Thread(target=run)
    thread.start()
    assert model.started.wait(5)
    assert gate.interactive() == 1
    thread.join(5)
    assert not thread.is_alive() and isinstance(outcome[0], ModelCancelled)
    assert model.dropped.wait(5) and not model.finished  # llama-server would stop generating here


def test_a_cancelled_step_is_retried_after_the_person_is_idle_and_loses_nothing():
    model = StreamModel(lambda n: ("hang", {"content": "x"}) if n == 0 else ("text", {"content": "", "tool_calls": [call("sandbox_run", {"command": "echo hi"})]}) if n == 1 else ("text", {"content": "All done."}))
    clock = Clock()
    gate = ModelGate(model.url, clock=clock)
    sandbox = FakeSandbox()
    naps: list[float] = []

    def sleep(seconds: float) -> None:
        naps.append(seconds)
        clock.t += seconds

    def cancel_first_step() -> None:
        assert model.started.wait(5)
        gate.interactive()

    threading.Thread(target=cancel_first_step, daemon=True).start()
    result = AgentRunner(model.url, sandbox, FakeBrowser(), gate=gate, sleep=sleep, clock=clock)({"name": "job", "prompt": "p"}, lambda: False)
    assert result.status == "ok" and result.answer == "All done."
    assert len(model.requests) == 3  # cancelled, retried, then the report
    assert model.requests[0]["stream"] is True
    assert sum(naps) >= IDLE_SECONDS - 1  # it waited for the person to be idle before trying again
    assert sandbox.commands == ["echo hi"]  # the tool ran exactly once


def test_a_tool_run_is_never_cancelled():
    started, release = threading.Event(), threading.Event()
    ran: list[str] = []

    class SlowSandbox:
        def run(self, command, timeout=120, background=False):
            started.set()
            assert release.wait(5)
            ran.append(command)
            return {"exitCode": 0, "output": "done", "timedOut": False}

    model = StreamModel(lambda n: ("text", {"content": "", "tool_calls": [call("sandbox_run", {"command": "echo hi"})]}) if n == 0 else ("text", {"content": "Report."}))
    gate = ModelGate(model.url, idle_seconds=0)
    box: list[object] = []
    thread = threading.Thread(target=lambda: box.append(AgentRunner(model.url, SlowSandbox(), FakeBrowser(), gate=gate)({"name": "job", "prompt": "p"}, lambda: False)))
    thread.start()
    assert started.wait(5)  # the tool is running now
    assert gate.interactive() == 0  # nothing to cancel: no model call is in flight
    release.set()
    thread.join(10)
    result = box[0]
    assert result.status == "ok" and ran == ["echo hi"] and [s["ok"] for s in result.steps] == [True]


def test_the_interactive_route_tells_the_gate(tmp_path):
    model = StreamModel(lambda n: ("text", {"content": "x"}))
    gate = ModelGate(model.url)
    server = make_server(Store(str(tmp_path / "c.db")), 0, gate=gate)
    threading.Thread(target=server.serve_forever, daemon=True).start()
    import urllib.request

    request = urllib.request.Request(f"http://127.0.0.1:{server.server_port}/api/model/interactive", b"{}", {"content-type": "application/json"}, method="POST")
    with urllib.request.urlopen(request, timeout=5) as response:
        assert response.status == 200 and json.load(response) == {"ok": True, "cancelled": 0}
    server.shutdown()
    assert not gate.is_free()


def test_a_reply_closed_under_a_blocked_read_is_a_connection_error_not_a_thread_traceback(capsys):
    """2026-12-09 store.log: http.client sets response.fp to None on close, so readline() raised AttributeError inside the reader thread."""
    class Closed(http.client.HTTPResponse):
        def __init__(self) -> None:  # no socket: the point is only that readline raises
            pass

        def readline(self, limit: int | None = -1) -> bytes:
            raise AttributeError("'NoneType' object has no attribute 'readline'")

    seen: list[BaseException] = []

    def consume() -> None:
        try:
            for _ in ModelGate._lines(_Call(), Closed()):
                pass
        except BaseException as error:  # noqa: BLE001
            seen.append(error)

    reader = threading.Thread(target=consume, daemon=True)
    reader.start()
    reader.join(5)  # unfixed, the dead reader thread never reports and this side waits forever: the call hangs
    assert not reader.is_alive(), "the call hung after its reader thread died"
    assert len(seen) == 1 and isinstance(seen[0], OSError)
    assert "Exception in thread" not in capsys.readouterr().err
