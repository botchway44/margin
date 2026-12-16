"""A scheduled run decides ONCE, at its start, whether the person's browser is there: closed app plus the hidden browser granted
means the hidden browser does the whole run (signed out), and the result says so. Never switched in the middle of a run."""
from __future__ import annotations

from test_bridge import FakeDesktop
from test_schedule import FakeModel, FakeSandbox, call

from chatstore.agent_run import AgentRunner
from chatstore.bridge import SignedInBrowser
from chatstore.connectors.signed_in import REASON

BOTH = [{"connector": "web"}, {"connector": "signed_in_browser"}]
ONLY_MINE = [{"connector": "signed_in_browser"}]


class Headless:
    def __init__(self) -> None:
        self.requests: list[dict] = []

    def run(self, request: dict) -> dict:
        self.requests.append(request)
        return {"ok": True, "tab": 1, "url": "https://x.test/", "title": "T", "items": [], "text": "public page"}


def job(access: list[dict], jid: str) -> dict:
    return {"id": jid, "name": "n", "prompt": "p", "access": access}


def open_then_done() -> list[dict]:
    return [{"content": "", "tool_calls": [call("browser_open", {"url": "x.test"}, "a")]}, {"content": "done"}]


def test_app_closed_and_hidden_granted_runs_in_the_hidden_browser_and_says_so():
    headless = Headless()
    model = FakeModel(open_then_done())
    runner = AgentRunner(model.url, FakeSandbox(), headless, signed_in=SignedInBrowser())  # nobody paired: the app is closed
    result = runner(job(BOTH, "j-00000010"), lambda: False)
    assert result.status == "ok" and result.steps[0]["ok"] is True
    assert headless.requests and headless.requests[0]["action"] == "open"
    system = model.requests[0]["messages"][0]["content"]
    assert "not available for this run" in system and "background browser, which is signed out" in system
    assert "uses the person's signed-in browser" not in system  # no signed-in paragraph: the run has no signed-in powers
    assert result.unavailable == [{"source": "signed_in_browser", "label": "My signed-in browser", "reason": REASON}]


def test_without_the_hidden_browser_granted_nothing_changes():
    headless = Headless()
    model = FakeModel(open_then_done())
    runner = AgentRunner(model.url, FakeSandbox(), headless, signed_in=SignedInBrowser())
    result = runner(job(ONLY_MINE, "j-00000011"), lambda: False)
    assert headless.requests == []
    assert result.steps[0]["ok"] is False and "Margin app to be open" in result.steps[0]["result"]
    assert result.unavailable == []


def test_app_open_at_the_start_uses_the_persons_browser_and_no_fallback_entry():
    bridge = SignedInBrowser()
    desktop = FakeDesktop(bridge)
    headless = Headless()
    try:
        model = FakeModel(open_then_done())
        runner = AgentRunner(model.url, FakeSandbox(), headless, signed_in=bridge)
        result = runner(job(BOTH, "j-00000012"), lambda: False)
        assert headless.requests == []
        assert [r["action"] for r in desktop.seen][:1] == ["open"]
        assert result.unavailable == []
        assert "not available for this run" not in model.requests[0]["messages"][0]["content"]
    finally:
        desktop.stop.set()


class Clock:
    def __init__(self) -> None:
        self.now = 0.0

    def __call__(self) -> float:
        return self.now


def pinned(runner: AgentRunner, access: list[dict]) -> dict:
    state: dict = {"access": access}
    runner._pin_unavailable(state)
    return state


def owner_of(runner: AgentRunner, state: dict) -> str:
    return runner.plan(state["access"], state)[1]["browser_open"].id


def test_an_app_that_closes_after_the_start_is_not_switched_to_the_hidden_browser():
    clock = Clock()
    bridge = SignedInBrowser(clock=clock)
    bridge.hello("a" * 20)  # connected at the start
    runner = AgentRunner("http://127.0.0.1:1", FakeSandbox(), Headless(), signed_in=bridge)
    state = pinned(runner, BOTH)
    assert "off" not in state and owner_of(runner, state) == "signed_in_browser"
    clock.now = 60.0  # the app has gone quiet
    assert not bridge.connected()
    assert owner_of(runner, state) == "signed_in_browser"  # still the person's browser: it fails the old way, it is never swapped


def test_the_choice_is_pinned_once_even_if_the_app_connects_later():
    bridge = SignedInBrowser(clock=Clock())
    runner = AgentRunner("http://127.0.0.1:1", FakeSandbox(), Headless(), signed_in=bridge)
    state = pinned(runner, BOTH)
    assert state["off"] == {"signed_in_browser"} and owner_of(runner, state) == "web"
    bridge.hello("b" * 20)  # the app shows up after the decision
    assert bridge.connected() and owner_of(runner, state) == "web"


def test_the_fallback_never_gives_the_hidden_browser_signed_in_powers():
    runner = AgentRunner("http://127.0.0.1:1", FakeSandbox(), Headless(), signed_in=SignedInBrowser())
    state = pinned(runner, BOTH)
    names = {t["function"]["name"] for t in runner.tools(BOTH, state)}
    assert "browser_upload" not in names and "browser_open" in names
    assert all(connector.id != "signed_in_browser" for connector, _g in runner.plan(BOTH, state)[0])


def test_no_fallback_when_the_hidden_browser_is_blocked_in_connectors(tmp_path):
    from chatstore.connectors.permissions import ConnectorPermissions

    permissions = ConnectorPermissions(tmp_path / "permissions.json")
    permissions.update("web", {name: "no" for name in AgentRunner("http://127.0.0.1:1", FakeSandbox(), Headless()).connectors.get("web").tool_names()}, groups={"reads": "blocked", "changes": "blocked"})
    runner = AgentRunner("http://127.0.0.1:1", FakeSandbox(), Headless(), signed_in=SignedInBrowser(), permissions=permissions)
    state = pinned(runner, BOTH)
    assert "off" not in state and "fallback" not in state  # the instructions never promise a browser that every call refuses


def test_a_legacy_job_with_signed_in_true_falls_back_because_the_hidden_browser_is_on_by_default():
    headless = Headless()
    model = FakeModel(open_then_done())
    runner = AgentRunner(model.url, FakeSandbox(), headless, signed_in=SignedInBrowser())  # the app is closed
    result = runner({"id": "j-00000015", "name": "mail", "prompt": "p", "signedIn": True}, lambda: False)  # an older job: no `access` list
    assert headless.requests and result.steps[0]["ok"] is True
    assert result.unavailable and result.unavailable[0]["source"] == "signed_in_browser"
