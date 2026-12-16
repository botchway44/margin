"""Signed-in jobs: the fingerprint, the bridge queue, and a run that uses it."""

import json
import threading
import time
import urllib.error
import urllib.request
from pathlib import Path

import pytest

from chatstore.agent_run import AgentRunner
from chatstore.bridge import NOT_OPEN, BridgeError, SignedInBrowser
from chatstore.db import Store
from chatstore.schedule import JobBook, JobError, Scheduler, fingerprint
from chatstore.server import make_server

from test_schedule import FakeModel, FakeSandbox, call, make, yes

TOKEN = "t" * 32


def test_the_fingerprint_matches_the_shared_vectors_and_changes_with_signed_in():
    vectors = json.loads((Path(__file__).parent / "fingerprint-vectors.json").read_text())
    for item in vectors:
        assert fingerprint(item["job"]) == item["fingerprint"]  # the desktop app is tested against the same file
    base = vectors[0]["job"]
    assert fingerprint({**base, "signedIn": True}) != fingerprint(base)
    assert fingerprint({**base, "signedIn": False}) == fingerprint(base)  # an old job keeps its fingerprint


def has_signed_in(job):
    return any(g["connector"] == "signed_in_browser" for g in job["access"])


def test_turning_signed_in_on_or_off_needs_a_new_yes(tmp_path):
    sched, _, _, _ = make(tmp_path)
    job = yes(sched, sched.create("mail", "check my inbox", "every 1h")["id"])
    assert job["approved"] is True and not has_signed_in(job)
    assert sched.update(job["id"], legacy={"signedIn": False})["approved"] is True  # unchanged: still approved
    on = sched.update(job["id"], legacy={"signedIn": True})
    assert has_signed_in(on) and on["approved"] is False and on["nextRun"] is None
    yes(sched, job["id"])
    assert sched.book.get(job["id"])["approved"] is True
    assert sched.update(job["id"], legacy={"signedIn": False})["approved"] is False
    with pytest.raises(JobError, match="true or false"):
        sched.update(job["id"], legacy={"signedIn": "yes"})
    with pytest.raises(JobError, match="true or false"):
        sched.create("x", "p", "every 1h", legacy={"signedIn": 1})
    assert has_signed_in(sched.create("x", "p", "every 1h", legacy={"signedIn": True}))


def test_an_approval_of_the_old_text_does_not_carry_over_when_signed_in_is_set_in_the_file(tmp_path):
    sched, _, _, _ = make(tmp_path)
    job = yes(sched, sched.create("mail", "check", "every 1h")["id"])
    sched.book.update(job["id"], signedIn=True)  # someone edits jobs.json
    assert sched._ok(sched.book.get(job["id"])) is False


# ---- the queue --------------------------------------------------------------------------------

def test_no_desktop_app_means_a_clear_error_and_no_waiting():
    bridge = SignedInBrowser()
    reply = bridge.run({"action": "open", "url": "https://a.test"}, timeout=5)
    assert reply["ok"] is False and NOT_OPEN in reply["error"]
    bridge.hello(TOKEN)
    clock = [0.0]
    old = SignedInBrowser(clock=lambda: clock[0])
    old.hello(TOKEN)
    clock[0] = 11  # no poll for 11 seconds: not connected
    assert NOT_OPEN in old.run({"action": "open"}, timeout=5)["error"]


def test_a_request_goes_to_the_app_and_the_answer_comes_back():
    bridge = SignedInBrowser()
    bridge.hello(TOKEN)
    got: list[dict] = []

    def desktop():
        request = bridge.next(TOKEN, 5)
        got.append(request)
        bridge.result(TOKEN, request["id"], {"ok": True, "tab": 3})

    thread = threading.Thread(target=desktop)
    thread.start()
    reply = bridge.run({"action": "open", "url": "https://a.test", "run": "r1"}, timeout=5)
    thread.join()
    assert reply == {"ok": True, "tab": 3}
    assert got[0]["url"] == "https://a.test" and got[0]["run"] == "r1" and got[0]["id"]


def test_the_token_is_checked_on_every_call():
    bridge = SignedInBrowser()
    with pytest.raises(BridgeError):
        bridge.next(TOKEN, 0)  # nobody said hello
    bridge.hello(TOKEN)
    with pytest.raises(BridgeError):
        bridge.next("x" * 32, 0)
    with pytest.raises(BridgeError):
        bridge.result("x" * 32, "abc", {"ok": True})
    with pytest.raises(BridgeError):
        bridge.hello("short")
    bridge.hello(TOKEN)  # the connected app may say hello again with its own token
    assert bridge.next(TOKEN, 0) is None


class Tick:
    def __init__(self):
        self.t = 100.0

    def __call__(self):
        return self.t


def test_a_stranger_cannot_take_over_while_an_app_is_connected_but_a_restarted_app_can_after_a_few_seconds():
    clock = Tick()
    bridge = SignedInBrowser(clock=clock)
    bridge.hello(TOKEN)
    clock.t += 1
    bridge.next(TOKEN, 0)  # the real app keeps asking for work
    clock.t += 3
    with pytest.raises(BridgeError, match="already connected"):
        bridge.hello("n" * 32)  # another program says hello: refused, the real app keeps its pairing
    assert bridge.next(TOKEN, 0) is None
    clock.t += 30  # the app quit and restarted: nobody has asked for work for a while
    bridge.hello("n" * 32)
    with pytest.raises(BridgeError):
        bridge.next(TOKEN, 0)  # the old token is dead
    assert bridge.next("n" * 32, 0) is None


def test_a_wrong_token_cannot_answer_a_pending_request():
    bridge = SignedInBrowser()
    bridge.hello(TOKEN)
    result: list[dict] = []
    thread = threading.Thread(target=lambda: result.append(bridge.run({"action": "snapshot"}, timeout=2)))
    thread.start()
    request = bridge.next(TOKEN, 5)
    with pytest.raises(BridgeError):
        bridge.result("x" * 32, request["id"], {"ok": True, "text": "forged"})
    thread.join()
    assert result[0]["ok"] is False and "did not answer" in result[0]["error"]
    with pytest.raises(BridgeError):
        bridge.result(TOKEN, request["id"], {"ok": True})  # too late: nobody waits


def test_a_request_that_nobody_answers_times_out():
    bridge = SignedInBrowser()
    bridge.hello(TOKEN)
    stop = threading.Event()

    def keep_polling():
        while not stop.is_set():
            bridge.next(TOKEN, 0.2)

    thread = threading.Thread(target=keep_polling)
    thread.start()
    began = time.monotonic()
    reply = bridge.run({"action": "snapshot"}, timeout=1)
    stop.set()
    thread.join()
    assert reply["ok"] is False and "did not answer" in reply["error"] and time.monotonic() - began < 4


def test_the_app_leaving_during_a_request_fails_it():
    clock = [0.0]
    bridge = SignedInBrowser(clock=lambda: clock[0])
    bridge.hello(TOKEN)
    bridge._last_poll = -100  # (it asked once, long ago)
    assert NOT_OPEN in bridge.run({"action": "snapshot"}, timeout=5)["error"]


# ---- a run ------------------------------------------------------------------------------------

class FakeDesktop(threading.Thread):
    """Plays the desktop app: answers bridge requests from a fake page."""

    def __init__(self, bridge):
        super().__init__(daemon=True)
        self.bridge = bridge
        self.seen: list[dict] = []
        self.stop = threading.Event()
        bridge.hello(TOKEN)
        self.start()

    def run(self):
        while not self.stop.is_set():
            request = self.bridge.next(TOKEN, 0.2)
            if request is None:
                continue
            self.seen.append(request)
            reply = {"ok": True, "tab": 5, "url": request.get("url", ""), "title": "Cookies"} if request["action"] == "open" else \
                {"ok": True, "title": "Cookies", "url": "https://x.test/", "items": [], "text": '{"cookies": {"margin": "yes"}}'}
            self.bridge.result(TOKEN, request["id"], reply)


def test_a_signed_in_run_uses_the_bridge_and_a_plain_run_never_does():
    bridge = SignedInBrowser()
    desktop = FakeDesktop(bridge)

    class Headless:
        def __init__(self):
            self.requests = []

        def run(self, request):
            self.requests.append(request)
            return {"ok": True, "tab": 1, "url": "https://x.test/", "title": "T", "items": [], "text": "empty browser"}

    headless = Headless()
    script = [{"content": "", "tool_calls": [call("browser_open", {"url": "x.test/cookies"}, "a"), call("browser_snapshot", {}, "b")]}, {"content": "done"}]
    try:
        model = FakeModel(list(script))
        runner = AgentRunner(model.url, FakeSandbox(), headless, signed_in=bridge)
        result = runner({"id": "j-00000001", "name": "mail", "prompt": "p", "signedIn": True}, lambda: False)
        assert result.status == "ok" and "margin" in json.dumps(result.steps)
        assert headless.requests == []  # never the empty browser
        assert [r["action"] for r in desktop.seen] == ["open", "snapshot", "end"]
        assert all(r["run"] == desktop.seen[0]["run"] and "private" not in r for r in desktop.seen)
        assert "signed-in browser" in model.requests[0]["messages"][0]["content"]
        assert "hand_over" in model.requests[0]["messages"][0]["content"]

        plain = FakeModel(list(script))
        runner = AgentRunner(plain.url, FakeSandbox(), headless, signed_in=bridge)
        runner({"id": "j-00000002", "name": "news", "prompt": "p"}, lambda: False)
        assert headless.requests and all("private" in r for r in headless.requests)
        assert len(desktop.seen) == 3  # the desktop app saw nothing of the plain run
    finally:
        desktop.stop.set()


def test_a_signed_in_run_without_the_app_open_and_without_the_hidden_browser_says_so_and_does_not_fall_back():
    bridge = SignedInBrowser()  # nobody paired

    class Headless:
        def run(self, request):
            raise AssertionError("must never be used for a signed-in job")

    model = FakeModel([{"content": "", "tool_calls": [call("browser_open", {"url": "x.test"})]}, {"content": "I could not open it."}])
    runner = AgentRunner(model.url, FakeSandbox(), Headless(), signed_in=bridge)
    # the job holds only the person's browser: the hidden one is not granted, so there is nothing to fall back to (test_agent_run_fallback.py has the case that has it)
    result = runner({"id": "j-00000003", "name": "mail", "prompt": "p", "access": [{"connector": "signed_in_browser"}]}, lambda: False)
    assert result.steps[0]["ok"] is False and "Margin app to be open" in result.steps[0]["result"]
    assert result.unavailable == []


def test_signed_in_tools_exist_even_without_a_headless_browser():
    bridge = SignedInBrowser()
    runner = AgentRunner("http://127.0.0.1:1", None, None, signed_in=bridge)
    assert not any(t["function"]["name"].startswith("browser_") for t in runner.tools())
    assert any(t["function"]["name"] == "browser_open" for t in runner.tools([{"connector": "signed_in_browser"}]))


# ---- over HTTP --------------------------------------------------------------------------------

def test_the_http_routes_check_the_token_and_cannot_enqueue(tmp_path):
    bridge = SignedInBrowser()
    server = make_server(Store(str(tmp_path / "c.db")), 0, bridge=bridge)
    threading.Thread(target=server.serve_forever, daemon=True).start()
    base = f"http://127.0.0.1:{server.server_port}"

    def send(method, path, body=None, token=None):
        headers = {"content-type": "application/json"}
        if token:
            headers["x-bridge-token"] = token
        request = urllib.request.Request(base + path, json.dumps(body).encode() if body is not None else None, headers, method=method)
        try:
            with urllib.request.urlopen(request, timeout=10) as response:
                return response.status, json.loads(response.read())
        except urllib.error.HTTPError as error:
            return error.code, json.loads(error.read())

    try:
        assert send("GET", "/api/bridge/next?wait=0", token=TOKEN)[0] == 403  # not paired
        assert send("POST", "/api/bridge/hello", {"token": TOKEN})[0] == 200
        assert send("GET", "/api/bridge/next?wait=0")[0] == 403  # no token header
        assert send("GET", "/api/bridge/next?wait=0", token="x" * 32)[0] == 403
        assert send("GET", "/api/bridge/next?wait=0", token=TOKEN) == (200, {"request": None})
        assert send("POST", "/api/bridge/result", {"token": "x" * 32, "id": "a", "reply": {}})[0] == 403
        assert send("POST", "/api/bridge/enqueue", {"token": TOKEN, "action": "open"})[0] in (404, 400)  # there is no way in over HTTP
        result: list[dict] = []
        thread = threading.Thread(target=lambda: result.append(bridge.run({"action": "snapshot"}, timeout=10)))
        thread.start()
        status, body = send("GET", "/api/bridge/next?wait=5", token=TOKEN)
        assert status == 200 and body["request"]["action"] == "snapshot"
        assert send("POST", "/api/bridge/result", {"token": TOKEN, "id": body["request"]["id"], "reply": {"ok": True, "text": "hi"}})[0] == 200
        thread.join()
        assert result == [{"ok": True, "text": "hi"}]
    finally:
        server.shutdown()


def test_the_schedule_routes_take_signed_in(tmp_path):
    sched, _, _, _ = make(tmp_path)
    server = make_server(Store(str(tmp_path / "c.db")), 0, scheduler=sched)
    threading.Thread(target=server.serve_forever, daemon=True).start()
    base = f"http://127.0.0.1:{server.server_port}"

    def send(path, body):
        request = urllib.request.Request(base + path, json.dumps(body).encode(), {"content-type": "application/json"})
        try:
            with urllib.request.urlopen(request, timeout=10) as response:
                return response.status, json.loads(response.read())
        except urllib.error.HTTPError as error:
            return error.code, json.loads(error.read())

    try:
        job = send("/api/schedule/create", {"name": "m", "prompt": "p", "schedule": "every 1h", "signedIn": True})[1]["job"]
        assert has_signed_in(job)
        yes(sched, job["id"])
        off = send("/api/schedule/update", {"id": job["id"], "signedIn": False})[1]["job"]
        assert not has_signed_in(off) and off["approved"] is False
        assert send("/api/schedule/update", {"id": job["id"], "signedIn": "x"})[0] == 400
    finally:
        server.shutdown()
