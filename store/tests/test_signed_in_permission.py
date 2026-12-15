"""The signed-in browser has the same three settings as every other connector's tools (Blocked, Needs approval, Always allow), kept in the same
file. A setting is a ceiling for a scheduled job, never a grant (C-137). Throwaway folders, no ports beyond 127.0.0.1."""

import json
import threading
from pathlib import Path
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


def declare(perms, registry):
    for connector in registry.all():  # what server.py does once at start
        perms.declare(connector.id, connector.permission_reads, connector.strict_default, connector.permission_own, everything=connector.permission_everything)


class Headless:
    def __init__(self):
        self.requests = []

    def run(self, request):
        self.requests.append(request)
        return {"ok": True, "tab": 1, "url": "https://x.test/", "title": "T", "items": [], "text": "public"}


@pytest.fixture
def served(tmp_path):
    perms = ConnectorPermissions(tmp_path / "connector-permissions.json")
    registry = default_registry(signed_in=SignedInBrowser())
    declare(perms, registry)
    catalog = ToolCatalog([BuiltInSources(registry)], permissions=perms)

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
    assert body["groups"]["reads"]["setting"] == ASK  # reading as the person asks too: the usual "reads are allowed" default does not apply here
    assert body["tools"] and all(t["setting"] == ASK for t in body["tools"])
    groups = {t["name"]: t["group"] for t in body["tools"]}
    assert groups["browser_snapshot"] == "reads" and all(g == "changes" for n, g in groups.items() if n != "browser_snapshot")
    assert send("GET", "/api/connectors/permissions")[1]["connectors"][SRC]["defaults"] == "strict"  # the page and chats read the same default


def test_always_allow_is_kept_for_the_signed_in_browser_only(served):
    perms, _catalog, send = served
    other = {"get_thing": "yes", "do_thing": "no"}
    perms.update("mcp-aaaaaa", other, tools={"do_thing": BLOCKED})
    before = perms.get("mcp-aaaaaa")
    status, body = send("PUT", PATH, {"groups": {"changes": ALLOW}})
    assert status == 200 and body["groups"]["changes"]["setting"] == ALLOW and body["groups"]["reads"]["setting"] == ASK  # acting is allowed; reading was not asked for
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


def test_reading_and_acting_are_separate_levels(served):
    perms, _catalog, send = served
    status, body = send("PUT", PATH, {"groups": {"reads": ALLOW}})
    assert status == 200 and body["groups"]["reads"]["setting"] == ALLOW and body["groups"]["changes"]["setting"] == ASK
    assert perms.setting(SRC, "browser_snapshot", "no") == ALLOW
    for acting in ("browser_open", "browser_click", "browser_type", "browser_eval", "browser_close"):
        assert perms.setting(SRC, acting, "no") == ASK  # a reading "Always allow" never covers opening, clicking or running code
    assert perms.setting(SRC, "browser_screenshot", "no") == ALLOW  # a screenshot is a read, like the chat treats it (it is declared in permission_reads, listed or not)
    send("PUT", PATH, {"groups": {"reads": BLOCKED}})
    assert perms.setting(SRC, "browser_screenshot", "no") == BLOCKED and perms.setting(SRC, "browser_snapshot", "no") == BLOCKED  # and Blocked reading blocks it too


def test_declaring_reads_never_changes_a_tools_own_label_or_a_jobs_signature(tmp_path):
    from chatstore.schedule import fingerprint
    from chatstore.toolsources.base import READ_NO

    perms = ConnectorPermissions(tmp_path / "p.json")
    registry = default_registry(signed_in=SignedInBrowser())
    before = BuiltInSources(registry)()
    snap = next(s for s in before if s.id == SRC).catalog(5).tools
    declare(perms, registry)
    after = next(s for s in BuiltInSources(registry)() if s.id == SRC).catalog(5).tools
    assert [(t.name, t.read_only, t.hash) for t in snap] == [(t.name, t.read_only, t.hash) for t in after]
    assert all(t.read_only == READ_NO for t in after)  # still "can change things" for unattended-run rules and signatures
    assert fingerprint({"id": "j", "name": "n", "prompt": "p", "schedule": "every 1h", "access": [{"connector": SRC}]})


def test_a_blocked_reading_level_refuses_a_snapshot_in_a_job_and_acting_stays_as_set(tmp_path):
    bridge = SignedInBrowser()
    desktop = FakeDesktop(bridge)
    perms = ConnectorPermissions(tmp_path / "p.json")
    declare(perms, default_registry(signed_in=bridge))
    perms.update(SRC, {"browser_snapshot": "no", "browser_open": "no"}, groups={"reads": BLOCKED})
    try:
        _result, model, _headless = run_job(perms, [{"connector": SRC}], tmp_path, [call("browser_open", {"url": "x.test"}, "a")], bridge)
        offered = {t["function"]["name"] for t in model.requests[0]["tools"]}
        assert "browser_snapshot" not in offered and "browser_open" in offered
    finally:
        desktop.stop.set()


def test_a_damaged_file_is_never_overwritten_by_a_change_to_one_connector(served):
    perms, _catalog, send = served
    perms.update("mcp-aaaaaa", {"get_thing": "yes", "do_thing": "no"}, tools={"do_thing": BLOCKED})  # another connector's Blocked tool
    path = perms.path
    good = path.read_text()
    path.write_text(good[: len(good) // 2])  # torn
    damaged = path.read_text()
    status, body = send("PUT", PATH, {"groups": {"changes": ALLOW}})
    assert status == 400 and "nothing was changed" in body["error"]
    assert path.read_text() == damaged and perms.damaged  # not replaced by a file holding only the signed-in browser
    assert any(p.name.startswith("connector-permissions.damaged-") for p in path.parent.iterdir())  # the copy is kept
    status, body = send("GET", PATH)
    assert body["damaged"] is True and body["damagedText"] and all(t["setting"] == BLOCKED for t in body["tools"])
    assert send("PUT", PATH, {"reset": True, "groups": {"changes": ALLOW}})[0] == 400  # reset is sent alone
    status, body = send("PUT", PATH, {"reset": True})
    assert status == 200 and body["damaged"] is False and body["groups"]["changes"]["setting"] == ASK
    assert send("PUT", PATH, {"groups": {"changes": ALLOW}})[0] == 200  # saving works again


def test_reset_is_refused_when_the_file_is_fine(served):
    perms, _catalog, send = served
    perms.update("mcp-aaaaaa", {"do_thing": "no"}, tools={"do_thing": BLOCKED})
    assert send("PUT", PATH, {"reset": True})[0] == 400 and perms.get("mcp-aaaaaa").tools == {"do_thing": BLOCKED}


# ---- the upgrade path: a file written by main (before reading was its own level) ----------------------------------------------

RANK = {BLOCKED: 0, ASK: 1, ALLOW: 2}
ALL_TOOLS = ["browser_open", "browser_snapshot", "browser_click", "browser_type", "browser_select", "browser_press", "browser_scroll", "browser_back",
             "browser_eval", "browser_close", "browser_screenshot", "browser_tabs"]  # the last two are not in the store's list: a chat asks about them anyway
MAIN_KNOWN = {n: "changes" for n in ["browser_open", "browser_snapshot", "browser_click", "browser_type", "browser_select", "browser_press", "browser_scroll", "browser_back", "browser_eval", "browser_close"]}
VARIANTS = {
    "remember only (no setting ever made)": ({}, {}),
    "acting Blocked": ({"changes": BLOCKED}, {}),
    "acting Needs approval": ({"changes": ASK}, {}),
    "acting Always allow": ({"changes": ALLOW}, {}),
    "one tool Blocked": ({}, {"browser_eval": BLOCKED}),
}


def main_era_file(path, groups, tools):
    path.write_text(json.dumps({"v": 1, "connectors": {SRC: {"defaults": "added", "groups": groups, "tools": tools, "known": MAIN_KNOWN}}}))


def before_setting(groups, tools, tool):
    """What main did for any tool of this connector: every tool was `changes`, whose default is Needs approval."""
    return tools.get(tool) or groups.get("changes") or ASK


def chat_setting(entry, tool, unknown):
    """What a chat does (ui/.../utils/connector-permissions.ts effectiveSetting) from the entry the store hands it."""
    from chatstore.connectors.permissions import default_setting

    group = entry.known.get(tool, unknown)
    if tool in entry.own:  # running code as you: its own level; Blocked when Reading or Acting is; an older per-tool entry is not that level
        if BLOCKED in {entry.groups.get(g) or default_setting(g, entry.defaults) for g in ("reads", "changes")} or entry.tools.get(tool) == BLOCKED:
            return BLOCKED
        return entry.levels.get(tool) or ASK
    return entry.tools.get(tool) or entry.groups.get(group) or default_setting(group, entry.defaults)


@pytest.mark.parametrize("name", list(VARIANTS))
def test_upgrading_from_main_never_makes_any_tool_more_permissive_for_chats_or_jobs(tmp_path, name):
    groups, tools = VARIANTS[name]
    path = tmp_path / "connector-permissions.json"
    main_era_file(path, groups, tools)
    perms = ConnectorPermissions(path)
    registry = default_registry(signed_in=SignedInBrowser())
    declare(perms, registry)
    runner = AgentRunner("http://127.0.0.1:1", FakeSandbox(), Headless(), signed_in=SignedInBrowser(), permissions=perms)
    connector = next(c for c in registry.all() if c.id == SRC)
    for stage in ("as upgraded", "after the store lists the connector again", "after an unrelated save"):
        if stage == "after the store lists the connector again":
            catalog = ToolCatalog([BuiltInSources(registry)], permissions=perms)
            catalog.fresh(SRC)  # remember(): rewrites the entry's known classes
        if stage == "after an unrelated save":
            perms.update("mcp-aaaaaa", {"x": "no"}, tools={"x": BLOCKED})
        entry = perms.get(SRC)
        assert entry.defaults == "strict", stage  # never the stored "added": under it reads default to Always allow
        for tool in ALL_TOOLS:
            before = before_setting(groups, tools, tool)
            assert RANK[perms.setting(SRC, tool, "no")] <= RANK[before], (name, stage, tool, "store/jobs")
            assert RANK[chat_setting(entry, tool, "reads")] <= RANK[before], (name, stage, tool, "chat")
            if tool in connector.tool_names():  # a job: Blocked removes a tool from its list, exactly as it did before
                assert (not runner.blocked(connector, tool)) <= (before != BLOCKED), (name, stage, tool, "job")
    if groups.get("changes") == BLOCKED:
        offered = {t["function"]["name"] for t in runner.tools([{"connector": SRC}])}
        assert not offered & {"browser_snapshot", "browser_open", "browser_click", "browser_eval"}  # nothing of it is offered to a job


def test_the_upgrade_gives_the_page_and_chats_the_same_answer_the_vectors_record(tmp_path):
    """store/tests/signed-in-upgrade-vectors.json is also read by the chat's own unit test (ui/apps/chat/tests/unit/signed-in-upgrade.test.ts)."""
    out = {}
    for name, (groups, tools) in VARIANTS.items():
        path = tmp_path / f"{len(out)}.json"
        main_era_file(path, groups, tools)
        perms = ConnectorPermissions(path)
        declare(perms, default_registry(signed_in=SignedInBrowser()))
        entries, damaged = perms.all()
        out[name] = {"overview": {"damaged": damaged, "connectors": {k: e.to_json() for k, e in entries.items() if k == SRC}},
                     "before": {t: before_setting(groups, tools, t) for t in ALL_TOOLS}}
    expected = json.loads((Path(__file__).parent / "signed-in-upgrade-vectors.json").read_text())
    assert out == expected


# ---- running code as you: a third level (browser_eval), Needs approval unless the person chose otherwise ---------------------

CODE = "browser_eval"


def test_running_code_starts_at_needs_approval_even_when_acting_is_always_allow(served):
    perms, _catalog, send = served
    status, body = send("PUT", PATH, {"groups": {"changes": ALLOW}})
    assert status == 200 and body["groups"]["changes"]["setting"] == ALLOW
    assert perms.setting(SRC, "browser_click", "no") == ALLOW
    assert perms.setting(SRC, CODE, "no") == ASK  # acting never covered code, and it still does not
    row = next(t for t in body["tools"] if t["name"] == CODE)
    assert row["setting"] == ASK and row["changed"] is False
    assert body["groups"]["changes"]["setting"] == ALLOW  # the Acting row is not "Mixed" because code differs


def test_the_code_level_is_validated_saved_and_kept(served):
    perms, _catalog, send = served
    status, body = send("PUT", PATH, {"tools": {CODE: "allow"}})
    assert status == 200 and next(t for t in body["tools"] if t["name"] == CODE)["setting"] == ALLOW
    assert perms.setting(SRC, CODE, "no") == ALLOW and perms.setting(SRC, "browser_click", "no") == ASK  # only code moved
    assert send("PUT", PATH, {"tools": {CODE: "sometimes"}})[0] == 400  # a value that is not blocked / ask / allow
    assert send("PUT", PATH, {"tools": {"browser_nope": "allow"}})[0] == 400  # a tool the connector does not have
    assert perms.setting(SRC, CODE, "no") == ALLOW  # the bad requests changed nothing
    stored = json.loads(perms.path.read_text())["connectors"][SRC]
    assert stored["levels"] == {CODE: ALLOW} and stored["tools"] == {}  # persisted as the level, not as a per-tool entry
    fresh = ConnectorPermissions(perms.path)
    fresh.declare(SRC, ("browser_snapshot",), True, ("browser_eval",))
    assert fresh.setting(SRC, CODE, "no") == ALLOW  # a restart keeps it


def test_the_code_level_is_not_erased_by_changing_acting_or_reading(served):
    perms, _catalog, send = served
    send("PUT", PATH, {"tools": {CODE: "allow"}})
    send("PUT", PATH, {"groups": {"changes": ASK}})
    send("PUT", PATH, {"groups": {"reads": ALLOW}})
    assert perms.setting(SRC, CODE, "no") == ALLOW


def test_blocked_acting_blocks_running_code_whatever_its_own_level_says(served):
    perms, _catalog, send = served
    send("PUT", PATH, {"tools": {CODE: "allow"}})
    status, body = send("PUT", PATH, {"groups": {"changes": BLOCKED}})
    assert status == 200 and perms.setting(SRC, CODE, "no") == BLOCKED and perms.is_blocked(SRC, CODE, "no")
    assert next(t for t in body["tools"] if t["name"] == CODE)["setting"] == BLOCKED
    send("PUT", PATH, {"groups": {"changes": ASK}})
    assert perms.setting(SRC, CODE, "no") == ALLOW  # unblocking gives back what the person had chosen for code, no more


def test_code_blocked_on_its_own_is_refused(served):
    perms, _catalog, send = served
    send("PUT", PATH, {"groups": {"changes": ALLOW}})
    send("PUT", PATH, {"tools": {CODE: "blocked"}})
    assert perms.is_blocked(SRC, CODE, "no") and not perms.is_blocked(SRC, "browser_click", "no")


def test_a_damaged_file_still_blocks_running_code(tmp_path):
    path = tmp_path / "connector-permissions.json"
    path.write_text("{not json")
    perms = ConnectorPermissions(path)
    perms.declare(SRC, ("browser_snapshot",), True, ("browser_eval",))
    assert perms.setting(SRC, CODE, "no") == BLOCKED


def test_always_allow_for_code_gives_a_job_nothing(tmp_path):
    perms = ConnectorPermissions(tmp_path / "p.json")
    registry = default_registry(signed_in=SignedInBrowser())
    declare(perms, registry)
    perms.update(SRC, {CODE: "no", "browser_open": "no"}, tools={CODE: ALLOW})
    bridge = SignedInBrowser()
    desktop = FakeDesktop(bridge)
    try:
        result, _model, headless = run_job(perms, [{"connector": "web"}], tmp_path, [call(CODE, {"js": "document.cookie", "tab": "app-1"}, "a")], bridge)
        assert [r["action"] for r in desktop.seen] in ([], ["end"])  # the job's access did not include the signed-in browser: the level granted nothing
    finally:
        desktop.stop.set()


def test_a_blocked_code_level_is_refused_in_a_job_that_has_the_browser(tmp_path):
    perms = ConnectorPermissions(tmp_path / "p.json")
    declare(perms, default_registry(signed_in=SignedInBrowser()))
    perms.update(SRC, {CODE: "no"}, tools={CODE: BLOCKED})
    runner = AgentRunner("http://127.0.0.1:1", FakeSandbox(), Headless(), signed_in=SignedInBrowser(), permissions=perms)
    text, ok = runner.call_tool(CODE, {"js": "1", "tab": "app-1"}, {"access": [{"connector": SRC}], "run": "r", "waited": 0.0})
    assert ok is False and "blocked" in text


def test_needs_approval_for_code_still_lets_an_approved_job_run_it(tmp_path):
    perms = ConnectorPermissions(tmp_path / "p.json")
    declare(perms, default_registry(signed_in=SignedInBrowser()))
    assert perms.setting(SRC, CODE, "no") == ASK and not perms.is_blocked(SRC, CODE, "no")  # a ceiling only: the job's own signed approval is the yes


def test_blocked_reading_blocks_running_code_too(served):
    perms, _catalog, send = served
    send("PUT", PATH, {"tools": {CODE: "allow"}})
    send("PUT", PATH, {"groups": {"changes": ALLOW}})
    status, body = send("PUT", PATH, {"groups": {"reads": BLOCKED}})
    assert status == 200 and perms.setting(SRC, CODE, "no") == BLOCKED and perms.is_blocked(SRC, CODE, "no")
    assert next(t for t in body["tools"] if t["name"] == CODE)["setting"] == BLOCKED
    assert perms.setting(SRC, "browser_click", "no") == ALLOW  # acting itself is not blocked
    send("PUT", PATH, {"groups": {"reads": ASK}})
    assert perms.setting(SRC, CODE, "no") == ALLOW


def test_an_older_file_that_already_says_browser_eval_allow_is_not_the_new_level(tmp_path):
    """DECISION: before this level existed nothing in the app wrote a per-tool entry for browser_eval, and running code always asked. An entry that is
    there (written by hand or through the API) must not turn into a silent Always allow on upgrade: it is ignored, and running code starts at Needs approval. (An older per-tool Blocked still blocks: an upgrade never loosens.)"""
    path = tmp_path / "connector-permissions.json"
    path.write_text(json.dumps({"v": 1, "connectors": {SRC: {"defaults": "strict", "groups": {"changes": "allow"}, "tools": {CODE: "allow"}, "known": {CODE: "changes"}}}}))
    perms = ConnectorPermissions(path)
    declare(perms, default_registry(signed_in=SignedInBrowser()))
    assert perms.setting(SRC, CODE, "no") == ASK
    assert chat_setting(perms.get(SRC), CODE, "changes") == ASK  # the chat reads the same answer
    assert perms.setting(SRC, "browser_click", "no") == ALLOW  # the rest of the file is untouched
    perms.update(SRC, {CODE: "no", "browser_click": "no"}, tools={CODE: ALLOW})
    assert perms.setting(SRC, CODE, "no") == ALLOW  # a real choice works
    assert json.loads(path.read_text())["connectors"][SRC]["levels"] == {CODE: ALLOW}


# ---- the one switch: Always allow everything in the signed-in browser ---------------------------------------------------------

SWITCH_TOOLS = ("browser_snapshot", "browser_click", "browser_open", CODE)


def test_the_switch_allows_reading_acting_and_running_code_and_is_kept_across_a_restart(served):
    perms, _catalog, send = served
    assert all(perms.setting(SRC, t, "no") == ASK for t in SWITCH_TOOLS)  # off: today's behaviour
    status, body = send("PUT", PATH, {"everything": True})
    assert status == 200 and body["everything"] is True and body["canEverything"] is True
    assert all(perms.setting(SRC, t, "no") == ALLOW for t in SWITCH_TOOLS)
    assert json.loads(perms.path.read_text())["connectors"][SRC]["everything"] is True
    fresh = ConnectorPermissions(perms.path)  # a restart, and so a new chat: the store file is the only memory
    declare(fresh, default_registry(signed_in=SignedInBrowser()))
    assert all(fresh.setting(SRC, t, "no") == ALLOW for t in SWITCH_TOOLS)
    send("PUT", PATH, {"everything": False})
    assert all(perms.setting(SRC, t, "no") == ASK for t in SWITCH_TOOLS)
    assert "everything" not in json.loads(perms.path.read_text())["connectors"][SRC]


def test_a_blocked_level_still_wins_over_the_switch(served):
    perms, _catalog, send = served
    send("PUT", PATH, {"everything": True})
    send("PUT", PATH, {"groups": {"changes": BLOCKED}})
    assert perms.setting(SRC, "browser_click", "no") == BLOCKED
    assert perms.setting(SRC, CODE, "no") == BLOCKED  # blocked acting blocks running code too
    assert perms.setting(SRC, "browser_snapshot", "yes") == ALLOW  # reading was not blocked
    send("PUT", PATH, {"groups": {"changes": ALLOW}})
    send("PUT", PATH, {"groups": {"reads": BLOCKED}})
    assert perms.setting(SRC, "browser_snapshot", "yes") == BLOCKED and perms.setting(SRC, CODE, "no") == BLOCKED


def test_the_switch_is_only_for_a_connector_that_offers_it_and_only_true_or_false(served):
    perms, _catalog, send = served
    assert send("PUT", PATH, {"everything": "yes"})[0] == 400
    assert send("PUT", "/api/connectors/google/permissions", {"everything": True})[0] in (400, 404)
    assert perms.setting(SRC, CODE, "no") == ASK


def test_a_damaged_file_still_blocks_with_the_switch_on(tmp_path):
    path = tmp_path / "connector-permissions.json"
    path.write_text("{ not json")
    perms = ConnectorPermissions(path)
    declare(perms, default_registry(signed_in=SignedInBrowser()))
    assert perms.setting(SRC, CODE, "no") == BLOCKED


def test_a_blocked_running_code_level_still_wins_over_the_switch(served):
    perms, _catalog, send = served
    send("PUT", PATH, {"tools": {CODE: BLOCKED}})
    status, body = send("PUT", PATH, {"everything": True})
    assert status == 200
    assert perms.setting(SRC, CODE, "no") == BLOCKED and perms.is_blocked(SRC, CODE, "no")
    assert next(t for t in body["tools"] if t["name"] == CODE)["setting"] == BLOCKED  # the row stays Blocked, so it can be set back
    assert perms.setting(SRC, "browser_click", "no") == ALLOW and perms.setting(SRC, "browser_snapshot", "yes") == ALLOW  # the others follow the switch
    send("PUT", PATH, {"tools": {CODE: ASK}})
    assert perms.setting(SRC, CODE, "no") == ALLOW  # unblocked: the switch applies again
