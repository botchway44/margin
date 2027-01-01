"""The scheduler rig: a clock, a scheduler, a fake model on a real HTTP port, a fake sandbox and browser (moved out of test_schedule.py; many test files use them)."""

import json
import threading
from datetime import datetime
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

from chatstore import ed25519
from chatstore.agent_run import AgentRunner
from chatstore.approval import approve_message
from chatstore.schedule import JobBook, RunResult, Scheduler
from chatstore.updates import Updates

SECRET = bytes.fromhex(
    "9d61b19deffd5a60ba844af492ec2cc44449c5697b326919703bac031cae7f60"
)  # a test key; the real private key never leaves the desktop app


NOW = datetime(2026, 12, 6, 10, 30).timestamp()  # a Sunday


class Clock:
    def __init__(self, t: float = NOW) -> None:
        self.t = t

    def __call__(self) -> float:
        return self.t


def make(tmp_path, runner=None, clock=None):
    clock = clock or Clock()
    calls: list[dict] = []

    def default(job, should_stop):
        calls.append(job)
        return RunResult(
            "ok",
            answer="did it",
            steps=[{"tool": "sandbox_run", "ok": True, "result": "x" * 900}],
        )

    sched = Scheduler(
        JobBook(tmp_path),
        runner or default,
        Updates(tmp_path / "updates.json", clock=clock),
        clock=clock,
    )
    sched.approver.register(
        ed25519.public_key(SECRET).hex()
    )  # the desktop app does this on its first start
    return sched, clock, calls, sched.updates


def yes(sched, job_id):
    """What the desktop app does after the person clicks Approve in its native dialog: sign (job, what was shown)."""
    fingerprint = sched.book.get(job_id)["fingerprint"]
    return sched.approve(
        job_id,
        fingerprint,
        ed25519.sign(SECRET, approve_message(job_id, fingerprint)).hex(),
    )


def settle(sched: Scheduler) -> None:
    for t in list(sched.threads):
        t.join(5)


class FakeModel(ThreadingHTTPServer):
    def __init__(self, replies):
        class Handler(BaseHTTPRequestHandler):
            def do_GET(handler):  # noqa: N805  /slots: is anyone else using the model?
                if handler.path != "/slots":  # no /metrics here, like a llama-server started without --metrics
                    handler.send_error(404)
                    return
                data = json.dumps(
                    [{"id": 0, "is_processing": bool(self.busy())}]
                ).encode()
                handler.send_response(200)
                handler.send_header("content-length", str(len(data)))
                handler.end_headers()
                handler.wfile.write(data)

            def do_POST(handler):  # noqa: N805
                body = json.loads(
                    handler.rfile.read(int(handler.headers["content-length"]))
                )
                self.requests.append(body)
                reply = (
                    next(self.replies)
                    if not callable(self.replies)
                    else self.replies(body)
                )
                if body.get(
                    "stream"
                ):  # like llama-server: the reply as server-sent events, whole message in one delta
                    delta = {
                        "content": reply.get("content", ""),
                        "tool_calls": [
                            {"index": i, **tc}
                            for i, tc in enumerate(reply.get("tool_calls") or [])
                        ],
                    }
                    data = (
                        b"data: "
                        + json.dumps({"choices": [{"delta": delta}]}).encode()
                        + b"\n\ndata: [DONE]\n\n"
                    )
                    handler.send_response(200)
                    handler.send_header("content-type", "text/event-stream")
                else:
                    data = json.dumps({"choices": [{"message": reply}]}).encode()
                    handler.send_response(200)
                handler.send_header("content-length", str(len(data)))
                handler.end_headers()
                handler.wfile.write(data)

            def log_message(handler, *a):  # noqa: N805
                pass

        super().__init__(("127.0.0.1", 0), Handler)
        self.replies = iter(replies) if isinstance(replies, list) else replies
        self.requests: list[dict] = []
        self.busy = lambda: False
        threading.Thread(target=self.serve_forever, daemon=True).start()

    @property
    def url(self) -> str:
        return f"http://127.0.0.1:{self.server_port}"


def call(name, args, i="c1"):
    return {
        "id": i,
        "type": "function",
        "function": {"name": name, "arguments": json.dumps(args)},
    }


class FakeSandbox:
    def __init__(self):
        self.commands = []

    def run(self, command, timeout=120, background=False):
        self.commands.append(command)
        return {"exitCode": 0, "output": "hello from the sandbox", "timedOut": False}


class FakeBrowser:
    def __init__(self):
        self.requests = []

    def run(self, request):
        self.requests.append(request)
        if request["action"] == "open":
            return {"ok": True, "tab": 7, "url": request["url"], "title": "T"}
        if request["action"] == "snapshot":
            return {
                "ok": True,
                "title": "T",
                "url": "https://x.test/",
                "items": ["1. [button] Go"],
                "text": "page words",
            }
        return {"ok": True, "url": "https://x.test/", "title": "T"}


def run_job(model, sandbox=None, browser=None, **kw):
    runner = AgentRunner(
        model.url, sandbox or FakeSandbox(), browser or FakeBrowser(), **kw
    )
    return runner({"name": "job", "prompt": "do the thing"}, lambda: False)
