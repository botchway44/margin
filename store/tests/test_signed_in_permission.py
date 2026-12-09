"""The signed-in browser has the same three settings as every other connector's tools (Blocked, Needs approval, Always allow), kept in the same
file. A setting is a ceiling for a scheduled job, never a grant (C-137). Throwaway folders, no ports beyond 127.0.0.1."""

import json
import threading
import urllib.error
import urllib.request

import pytest

from chatstore.agent_run import AgentRunner
from chatstore.bridge import SignedInBrowser
from chatstore.connectors import default_registry
from chatstore.connectors.permissions import ALLOW, ASK, BLOCKED, ConnectorPermissions
from chatstore.db import Store
from chatstore.server import make_server
from chatstore.toolsources import BuiltInSources, ToolCatalog

from test_bridge import FakeDesktop
from test_connector_permissions import UI_HEADERS, UI_ORIGIN
from test_schedule import FakeModel, FakeSandbox, call

SRC = "signed_in_browser"
PATH = f"/api/connectors/{SRC}/permissions"


class Headless:
    def __init__(self):
        self.requests = []

    def run(self, request):
        self.requests.append(request)
        return {"ok": True, "tab": 1, "url": "https://x.test/", "title": "T", "items": [], "text": "public"}


@pytest.fixture
def served(tmp_path):
    perms = ConnectorPermissions(tmp_path / "connector-permissions.json")
    catalog = ToolCatalog([BuiltInSources(default_registry(signed_in=SignedInBrowser()))], permissions=perms)

    class Sched:  # only the catalog is needed by the permission routes
        pass

    sched = Sched()
    sched.catalog = catalog
    server = make_server(Store(str(tmp_path / "c.db")), 0, {UI_ORIGIN}, scheduler=sched, permissions=perms)
    threading.Thread(target=server.serve_forever, daemon=True).start()
    base = f"http://127.0.0.1:{server.server_port}"
    with urllib.request.urlopen(urllib.request.Request(base + "/api/ui-token", headers=UI_HEADERS), timeout=10) as r:
        token = json.loads(r.read())["token"]

    def send(method, path, body=None):
        request = urllib.request.Request(base + path, json.dumps(body).encode() if body is not None else None, {"content-type": "application/json", "x-margin-ui": token}, method=method)
        try:
            with urllib.request.urlopen(request, timeout=10) as r:
                return r.status, json.loads(r.read())
        except urllib.error.HTTPError as error:
            return error.code, json.loads(error.read())

    yield perms, catalog, send
    server.shutdown()
    server.server_close()


def test_the_signed_in_browser_has_a_setting_that_starts_at_needs_approval(served):
    _perms, _catalog, send = served
    status, body = send("GET", PATH)
    assert status == 200 and body["sourceId"] == SRC
    assert body["groups"]["changes"]["setting"] == ASK  # it can click and type as the person: never Always allow until they say so
    assert body["tools"] and all(t["setting"] == ASK and t["group"] == "changes" for t in body["tools"])


def test_always_allow_is_kept_for_the_signed_in_browser_only(served):
    perms, _catalog, send = served
    other = {"get_thing": "yes", "do_thing": "no"}
    perms.update("mcp-aaaaaa", other, tools={"do_thing": BLOCKED})
    before = perms.get("mcp-aaaaaa")
    status, body = send("PUT", PATH, {"groups": {"changes": ALLOW}})
    assert status == 200 and body["groups"]["changes"]["setting"] == ALLOW and all(t["setting"] == ALLOW for t in body["tools"])
    assert perms.get("mcp-aaaaaa") == before  # nothing else moved
    assert perms.get("google").groups == {} and perms.get("web").groups == {}
    assert perms.setting(SRC, "browser_click", "no") == ALLOW and perms.setting("mcp-aaaaaa", "do_thing", "no") == BLOCKED


def test_a_damaged_file_blocks_the_signed_in_browser(tmp_path):
    path = tmp_path / "connector-permissions.json"
    path.write_text("{not json")
    assert ConnectorPermissions(path).setting(SRC, "browser_open", "no") == BLOCKED  # fails closed, like every tool


def run_job(perms, access, tmp_path, calls, desktop_bridge=None):
    bridge = desktop_bridge or SignedInBrowser()
    headless = Headless()
    model = FakeModel([{"content": "", "tool_calls": calls}, {"content": "done"}])
    runner = AgentRunner(model.url, FakeSandbox(), headless, signed_in=bridge, permissions=perms)
    result = runner({"id": "j-00000001", "name": "mail", "prompt": "p", "access": access}, lambda: False)
    return result, model, headless


def test_a_blocked_signed_in_browser_is_refused_in_a_job_and_the_desktop_never_hears_of_it(tmp_path):
    bridge = SignedInBrowser()
    desktop = FakeDesktop(bridge)
    perms = ConnectorPermissions(tmp_path / "p.json")
    perms.update(SRC, {"browser_open": "no", "browser_snapshot": "no"}, groups={"changes": BLOCKED})
    try:
        result, model, headless = run_job(perms, [{"connector": SRC}], tmp_path, [call("browser_open", {"url": "x.test"}, "a"), call("browser_snapshot", {}, "b")], bridge)
        assert [r['action'] for r in desktop.seen] in ([], ['end']) and headless.requests == []  # (only the end-of-run tidy-up may arrive) nothing reached the person's browser, and it did not fall back to the empty one
        offered = {t["function"]["name"] for t in model.requests[0]["tools"]}
        assert "browser_open" not in offered  # Blocked is not even offered
        assert any(n["source"] == SRC for n in result.unavailable)  # and the run says so
        assert all(s["ok"] is False for s in result.steps if s["tool"].startswith("browser_"))
        assert not any("cookie" in json.dumps(s).lower() for s in result.steps)
    finally:
        desktop.stop.set()


def test_the_job_cannot_name_a_blocked_tool_it_was_never_offered(tmp_path):
    perms = ConnectorPermissions(tmp_path / "p.json")
    runner = AgentRunner("http://127.0.0.1:1", FakeSandbox(), Headless(), signed_in=SignedInBrowser(), permissions=perms)
    perms.update(SRC, {"browser_open": "no"}, groups={"changes": BLOCKED})
    text, ok = runner.call_tool("browser_open", {"url": "x.test"}, {"access": [{"connector": SRC}], "run": "r", "waited": 0.0})
    assert ok is False and "blocked" in text


def test_always_allow_never_gives_a_job_the_signed_in_browser_it_was_not_approved_for(tmp_path):
    perms = ConnectorPermissions(tmp_path / "p.json")
    perms.update(SRC, {"browser_open": "no"}, groups={"changes": ALLOW})
    bridge = SignedInBrowser()
    desktop = FakeDesktop(bridge)
    try:
        result, model, headless = run_job(perms, [{"connector": "web"}], tmp_path, [call("browser_open", {"url": "x.test"}, "a")], bridge)
        assert [r["action"] for r in desktop.seen] in ([], ["end"])  # the job's access did not include it: the setting grants nothing
        assert headless.requests and all("private" in r for r in headless.requests)  # it got the public, signed-out browser
    finally:
        desktop.stop.set()


def test_needs_approval_still_lets_an_approved_job_run(tmp_path):
    perms = ConnectorPermissions(tmp_path / "p.json")  # the default: Needs approval. The job's own signed approval is the person's yes.
    bridge = SignedInBrowser()
    desktop = FakeDesktop(bridge)
    try:
        result, _model, headless = run_job(perms, [{"connector": SRC}], tmp_path, [call("browser_open", {"url": "x.test/cookies"}, "a")], bridge)
        assert result.status == "ok" and headless.requests == [] and [r["action"] for r in desktop.seen][:1] == ["open"]
    finally:
        desktop.stop.set()
