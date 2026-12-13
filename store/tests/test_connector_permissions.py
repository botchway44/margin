"""Connector permissions (connectors/permissions.py, GET/PUT /api/connectors/<id>/permissions): what is Blocked, what asks first and
what is always allowed, and that every place a tool can be offered or run obeys it. Fake servers on 127.0.0.1, throwaway folders and
ports; never the live store, 8123 or 8124."""

import json
import os
import threading
import urllib.error
import urllib.request
from pathlib import Path

import pytest

from chatstore import ed25519
from chatstore.agent_run import AgentRunner
from chatstore.connectors import default_registry
from chatstore.connectors.permissions import ALLOW, ASK, BLOCKED, ConnectorPermissions, Entry, PermissionsError, effective, group_of, parse
from chatstore.db import Store
from chatstore.schedule import JobBook, Scheduler, fingerprint
from chatstore.server import make_server
from chatstore.toolsources import BuiltInSources, ToolCatalog
from chatstore.toolsources.mcp import McpSources, read_hint
from chatstore.toolsources.runtime import prepare_run
from chatstore.updates import Updates

from fake_google import FakeGoogle
from fake_mcp import FakeMcp, prefs_with, tool
from test_google import BOTH, CLIENT, build, connect
from test_schedule import SECRET, Clock

HERE = Path(__file__).parent
NEEDLE = "header-needle-value"
UI_ORIGIN = "http://127.0.0.1:8123"
UI_HEADERS = {"Origin": UI_ORIGIN, "Sec-Fetch-Site": "same-site"}


@pytest.fixture
def fake():
    server = FakeMcp(name="Notes server")
    server.tools = [tool("get_file", "Get a file by id.", {"id": {"type": "string"}}, ["id"], {"readOnlyHint": True}),
                    tool("get_node", "Get one node.", {"id": {"type": "string"}}, ["id"], {"readOnlyHint": True, "destructiveHint": False}),
                    tool("create_frame", "Create a frame.", {"name": {"type": "string"}}, ["name"], {"readOnlyHint": False}),
                    tool("mystery", "No hints at all.", {}, [])]
    yield server
    server.stop()


def rig(tmp_path, fake):
    perms = ConnectorPermissions(tmp_path / "connector-permissions.json")
    entry = {"id": "7f3a9c", "name": "Notes", "url": fake.url, "enabled": True, "headers": json.dumps({"Authorization": NEEDLE})}
    catalog = ToolCatalog([BuiltInSources(default_registry()), McpSources(lambda: prefs_with(entry), frozenset())], permissions=perms)
    sched = Scheduler(JobBook(tmp_path), lambda job, stop: None, Updates(tmp_path / "updates.json", clock=Clock()), clock=Clock(), catalog=catalog)
    sched.approver.register(ed25519.public_key(SECRET).hex())
    return perms, catalog, sched


SRC = "mcp-7f3a9c"
LABELS = {"get_file": "claimed", "get_node": "claimed", "create_frame": "no", "mystery": "no"}


# ---- classification ------------------------------------------------------------------------------------

def test_the_shared_vectors_give_the_same_group_on_the_store_side():
    for v in json.loads((HERE / "permission-vectors.json").read_text())["vectors"]:
        assert group_of(read_hint(v["annotations"] or {})) == v["group"], v["why"]


def test_margins_own_reader_is_a_read_and_anything_unknown_can_change_things():
    assert [group_of(x) for x in ("yes", "claimed", "no", "", "maybe")] == ["reads", "reads", "changes", "changes", "changes"]


# ---- defaults (plan 5.2) -------------------------------------------------------------------------------

def test_defaults_for_a_server_the_person_added_reads_allow_and_changes_ask():
    entry = Entry()
    assert effective(entry, "get_file", "claimed") == ALLOW
    assert effective(entry, "create_frame", "no") == ASK
    assert effective(entry, "mystery", "no") == ASK  # no annotations: the write group, asks


def test_defaults_for_a_catalog_or_imported_server_everything_asks():
    entry = Entry(defaults="strict")
    assert {effective(entry, n, label) for n, label in LABELS.items()} == {ASK}


def test_the_tools_own_entry_beats_its_groups_which_beats_the_default():
    entry = Entry(groups={"reads": BLOCKED}, tools={"get_node": ALLOW})
    assert effective(entry, "get_file", "claimed") == BLOCKED
    assert effective(entry, "get_node", "claimed") == ALLOW
    assert effective(entry, "create_frame", "no") == ASK


# ---- the file ------------------------------------------------------------------------------------------

def test_a_change_is_kept_in_a_private_file_and_read_back(tmp_path):
    perms = ConnectorPermissions(tmp_path / "p.json")
    perms.update(SRC, LABELS, tools={"get_file": BLOCKED})
    assert oct((tmp_path / "p.json").stat().st_mode & 0o777) == "0o600"
    again = ConnectorPermissions(tmp_path / "p.json")
    assert again.setting(SRC, "get_file", "claimed") == BLOCKED and again.setting(SRC, "get_node", "claimed") == ALLOW


def test_a_group_setting_replaces_the_tools_own_entries_in_that_group_only(tmp_path):
    perms = ConnectorPermissions(tmp_path / "p.json")
    perms.update(SRC, LABELS, tools={"get_file": BLOCKED, "create_frame": ALLOW})
    perms.update(SRC, LABELS, groups={"reads": ASK})
    assert perms.setting(SRC, "get_file", "claimed") == ASK  # the group wins over the old entry
    assert perms.setting(SRC, "create_frame", "no") == ALLOW  # the other group is untouched


@pytest.mark.parametrize("groups,tools,why", [
    (None, {"ghost": BLOCKED}, "no tool called"),
    (None, {"get_file": "sometimes"}, "A setting is"),
    (None, {"get_file": True}, "A setting is"),
    ({"reads": "maybe"}, None, "A setting is"),
    ({"everything": ALLOW}, None, "two groups"),
    (None, {"../etc/passwd": BLOCKED}, "tool name"),
    (None, {"x" * 129: BLOCKED}, "tool name"),
    (None, ["get_file"], "tools must be"),
    ("reads", None, "groups must"),
    (None, None, "Say which"),
])
def test_a_bad_request_is_refused_with_a_plain_sentence_and_nothing_is_written(tmp_path, groups, tools, why):
    perms = ConnectorPermissions(tmp_path / "p.json")
    with pytest.raises(PermissionsError, match=why):
        perms.update(SRC, LABELS, groups, tools)
    assert not (tmp_path / "p.json").exists()


def test_one_bad_part_stops_the_whole_change(tmp_path):
    perms = ConnectorPermissions(tmp_path / "p.json")
    with pytest.raises(PermissionsError):
        perms.update(SRC, LABELS, groups={"reads": BLOCKED}, tools={"ghost": BLOCKED})
    assert perms.setting(SRC, "get_file", "claimed") == ALLOW


def test_a_crash_while_saving_leaves_the_old_file_whole(tmp_path, monkeypatch):
    perms = ConnectorPermissions(tmp_path / "p.json")
    perms.update(SRC, LABELS, tools={"get_file": BLOCKED})
    before = (tmp_path / "p.json").read_text()

    def crash(*args, **kw):
        raise OSError("power cut")

    monkeypatch.setattr(os, "replace", crash)
    with pytest.raises(OSError):
        perms.update(SRC, LABELS, tools={"get_node": BLOCKED})
    monkeypatch.undo()
    assert (tmp_path / "p.json").read_text() == before
    assert ConnectorPermissions(tmp_path / "p.json").setting(SRC, "get_file", "claimed") == BLOCKED


@pytest.mark.parametrize("text", ['{"v": 1, "connectors": {"mcp-7f', "", "[]", '{"v": 2, "connectors": {}}', '{"v": 1, "connectors": {"a": {"tools": {"x": "yes"}}}}',
                                  '{"v": 1, "connectors": {"a": {"extra": 1}}}', '{"v": 1, "connectors": {"bad id": {}}}', '{"v": 1, "connectors": []}'])
def test_a_torn_or_wrong_file_blocks_every_tool_and_is_kept_aside(tmp_path, text):
    path = tmp_path / "p.json"
    path.write_text(text)
    perms = ConnectorPermissions(path, clock=lambda: 1.0)
    assert perms.setting(SRC, "get_file", "claimed") == BLOCKED and perms.setting("google", "gmail_search", "yes") == BLOCKED  # fail closed
    assert perms.damaged and path.exists() and (tmp_path / "connector-permissions.damaged-1.json").read_text() == text
    with pytest.raises(PermissionsError):  # a change is NOT written over a damaged file: it would erase every other connector's settings (the copy aside is the only record)
        perms.update(SRC, LABELS, tools={"get_file": ALLOW})
    assert perms.damaged and path.read_text() == text and perms.setting(SRC, "get_file", "claimed") == BLOCKED
    perms.reset()  # only the person's explicit "Start again" clears it
    assert not perms.damaged and perms.setting(SRC, "get_node", "claimed") == ALLOW and (tmp_path / "connector-permissions.damaged-1.json").read_text() == text
    perms.update(SRC, LABELS, tools={"get_file": ALLOW})  # and saving works again after that
    assert perms.setting(SRC, "get_file", "claimed") == ALLOW


def test_parse_accepts_what_it_writes():
    assert parse(json.dumps({"v": 1, "connectors": {"mcp-a": {"defaults": "strict", "groups": {"reads": "ask"}, "tools": {"x": "blocked"}, "known": {"x": "reads"}}}})) == {"mcp-a": Entry("strict", {"reads": "ask"}, {"x": "blocked"}, {"x": "reads"})}


def test_the_class_of_each_tool_is_remembered_so_a_chat_need_not_know_the_servers_hints(tmp_path):
    perms = ConnectorPermissions(tmp_path / "p.json")
    perms.remember(SRC, LABELS)
    assert perms.get(SRC).known == {"get_file": "reads", "get_node": "reads", "create_frame": "changes", "mystery": "changes"}
    before = (tmp_path / "p.json").read_text()
    perms.remember(SRC, LABELS)  # nothing changed: nothing written
    assert (tmp_path / "p.json").read_text() == before
    perms.remember(SRC, {**LABELS, "get_node": "no"})  # the server now says it can change things
    assert perms.get(SRC).known["get_node"] == "changes"


def test_remembering_never_writes_over_a_damaged_file(tmp_path):
    path = tmp_path / "p.json"
    path.write_text("{ torn")
    perms = ConnectorPermissions(path, clock=lambda: 1.0)
    perms.remember(SRC, LABELS)
    assert path.read_text() == "{ torn" and perms.damaged and perms.setting(SRC, "get_file", "claimed") == BLOCKED


# ---- over HTTP -----------------------------------------------------------------------------------------

class Served:
    def __init__(self, tmp_path, fake, google=None):
        self.perms, self.catalog, self.sched = rig(tmp_path, fake)
        self.server = make_server(Store(str(tmp_path / "c.db")), 0, {UI_ORIGIN}, scheduler=self.sched, google=google, permissions=self.perms)
        threading.Thread(target=self.server.serve_forever, daemon=True).start()
        self.base = f"http://127.0.0.1:{self.server.server_port}"
        with urllib.request.urlopen(urllib.request.Request(self.base + "/api/ui-token", headers=UI_HEADERS), timeout=10) as r:
            self.page = json.loads(r.read())["token"]

    def send(self, method, path, body=None, token=True, ctype="application/json", raw=None):
        headers = {"content-type": ctype}
        if token:
            headers["x-margin-ui"] = self.page
        data = raw if raw is not None else (json.dumps(body).encode() if body is not None else None)
        request = urllib.request.Request(self.base + path, data, headers, method=method)
        try:
            with urllib.request.urlopen(request, timeout=10) as r:
                return r.status, json.loads(r.read())
        except urllib.error.HTTPError as error:
            return error.code, json.loads(error.read())

    def close(self):
        self.server.shutdown()
        self.server.server_close()


@pytest.fixture
def served(tmp_path, fake):
    s = Served(tmp_path, fake)
    yield s
    s.close()


PATH = "/api/connectors/mcp%3A7f3a9c/permissions"


def test_the_page_gets_each_tool_with_its_group_setting_and_the_groups(served):
    status, body = served.send("GET", PATH)
    assert status == 200 and body["ok"] and body["claimed"] is True and not body["damaged"]
    by = {t["name"]: t for t in body["tools"]}
    assert (by["get_file"]["group"], by["get_file"]["setting"]) == ("reads", ALLOW)
    assert (by["create_frame"]["group"], by["create_frame"]["setting"]) == ("changes", ASK)
    assert (by["mystery"]["group"], by["mystery"]["setting"]) == ("changes", ASK)
    assert body["groups"]["reads"] == {"title": "Read-only tools", "count": 2, "setting": ALLOW}
    assert body["groups"]["changes"]["count"] == 2


def test_a_group_shows_mixed_when_its_tools_differ(served):
    served.send("PUT", PATH, {"tools": {"get_file": BLOCKED}})
    _, body = served.send("GET", PATH)
    assert body["groups"]["reads"]["setting"] is None and body["groups"]["changes"]["setting"] == ASK


def test_put_saves_and_answers_with_the_new_state(served):
    status, body = served.send("PUT", PATH, {"groups": {"changes": BLOCKED}, "tools": {"get_file": ASK}})
    assert status == 200
    assert {t["name"]: t["setting"] for t in body["tools"]} == {"get_file": ASK, "get_node": ALLOW, "create_frame": BLOCKED, "mystery": BLOCKED}
    assert served.perms.setting(SRC, "create_frame", "no") == BLOCKED


def test_the_account_form_of_an_id_reaches_the_same_source(tmp_path, fake):
    google_fake = FakeGoogle()
    google = build(google_fake)
    connect(google, google_fake, "a@x.com")
    s = Served(tmp_path, fake, google)
    try:
        status, body = s.send("GET", "/api/connectors/google%3Aa%40x.com/permissions")
        assert status == 200 and body["sourceId"] == "google" and {t["name"]: t["setting"] for t in body["tools"] if t["setting"] != ALLOW} == {"sheets_update": ASK}  # Margin's own readers: always allow; the one tool that changes a sheet asks
        assert s.send("PUT", "/api/connectors/google%3Aa%40x.com/permissions", {"tools": {"gmail_search": BLOCKED}})[0] == 200
        assert s.perms.setting("google", "gmail_search", "yes") == BLOCKED
    finally:
        s.close()
        google_fake.close()


def test_put_needs_the_page_token_and_json(served):
    assert served.send("PUT", PATH, {"tools": {"get_file": BLOCKED}}, token=False)[0] == 403
    assert served.send("PUT", PATH, raw=b'{"tools": {"get_file": "blocked"}}', ctype="text/plain")[0] == 415
    assert served.perms.setting(SRC, "get_file", "claimed") == ALLOW
    assert served.send("POST", PATH, {"tools": {}})[0] in (404, 405, 400)  # no other verb changes it


def test_put_refuses_unknown_tools_bad_settings_and_a_huge_body(served):
    assert served.send("PUT", PATH, {"tools": {"ghost": BLOCKED}})[0] == 400
    assert served.send("PUT", PATH, {"tools": {"get_file": "never"}})[0] == 400
    assert served.send("PUT", PATH, {"surprise": 1})[0] == 400
    assert served.send("PUT", PATH, raw=b"[1,2")[0] == 400
    assert served.send("PUT", PATH, raw=b"[]")[0] == 400
    status, body = served.send("PUT", PATH, raw=b'{"tools": {"' + b"x" * 70_000 + b'": "blocked"}}')
    assert status == 413 and "too big" in body["error"]
    assert served.send("PUT", "/api/connectors/mcp%3Anone/permissions", {"tools": {"a": BLOCKED}})[0] == 404
    assert not served.perms.get(SRC).tools  # nothing above saved anything


@pytest.mark.parametrize("size", [70_000, 1_000_000, 4_000_000])
def test_a_refused_huge_body_is_answered_not_reset(served, size):
    """The refusal is read-and-discard first: a client still sending a body the OS cannot buffer (1 MB and up)
    used to get 'Connection reset by peer' instead of the 413 (the one-off CI failure of 2026-12-09)."""
    for _ in range(5):
        status, body = served.send("PUT", PATH, raw=b'{"tools": {"' + b"x" * size + b'": "blocked"}}')
        assert status == 413 and "too big" in body["error"]
    assert not served.perms.get(SRC).tools


def test_a_server_that_cannot_be_listed_cannot_have_new_tools_changed(tmp_path, fake):
    s = Served(tmp_path, fake)
    try:
        s.send("PUT", PATH, {"tools": {"get_file": BLOCKED}})
        fake.stop()
        s.catalog._cache.clear()
        status, body = s.send("PUT", PATH, {"tools": {"get_node": BLOCKED}})
        assert status == 409 and "could not be listed" in body["error"]
        status, body = s.send("GET", PATH)
        assert status == 200 and body["ok"] is False and body["tools"] == []
        assert s.send("PUT", PATH, {"tools": {"get_file": ALLOW}})[0] == 200  # a tool already on file can still be changed back
    finally:
        s.close()


def test_the_overview_has_only_what_was_changed_and_never_a_secret(served):
    served.send("PUT", PATH, {"tools": {"get_file": BLOCKED}})
    status, body = served.send("GET", "/api/connectors/permissions")
    assert status == 200 and body["connectors"][SRC]["tools"] == {"get_file": BLOCKED} and body["damaged"] is False
    assert body["connectors"][SRC]["known"] == {"get_file": "reads", "get_node": "reads", "create_frame": "changes", "mystery": "changes"}  # what a chat needs, no connecting
    every = json.dumps([body, served.send("GET", PATH)[1], served.send("GET", "/api/connectors/mcp%3A7f3a9c/tools/get_file")[1]])
    assert NEEDLE not in every
    assert NEEDLE not in (served.perms.path.read_text())


def test_one_tools_full_text_and_inputs_are_readable(served):
    status, body = served.send("GET", "/api/connectors/mcp%3A7f3a9c/tools/get_file")
    assert status == 200 and body["tool"]["description"] == "Get a file by id." and body["tool"]["schema"]["required"] == ["id"]
    assert body["tool"]["setting"] == ALLOW and body["claimed"] is True
    assert served.send("GET", "/api/connectors/mcp%3A7f3a9c/tools/ghost")[0] == 404


def test_a_blocked_google_tool_is_refused_by_the_store_and_nothing_reaches_google(tmp_path, fake):
    google_fake = FakeGoogle()
    google = build(google_fake)
    connect(google, google_fake, "a@x.com")
    s = Served(tmp_path, fake, google)
    try:
        s.perms.update("google", {"gmail_search": "yes", "gmail_read": "yes"}, tools={"gmail_search": BLOCKED})
        before = len(google_fake.requests) if hasattr(google_fake, "requests") else 0
        status, body = s.send("POST", "/api/google/tool", {"tool": "gmail_search", "args": {"account": "a@x.com", "query": "x"}})
        assert status == 403 and body["error"] == "'gmail_search' is blocked in Connectors, so the assistant cannot use it. Unblock it there to use it again."
        assert (len(google_fake.requests) if hasattr(google_fake, "requests") else 0) == before
        assert s.send("POST", "/api/google/tool", {"tool": "google_accounts", "args": {}})[0] == 200  # another tool still works
        s.perms.update("google", {"gmail_search": "yes"}, tools={"gmail_search": ASK})
        assert s.send("POST", "/api/google/tool", {"tool": "gmail_search", "args": {"account": "a@x.com", "query": "x"}})[0] == 200  # Needs approval is the page's card, not a refusal here
    finally:
        s.close()
        google_fake.close()


# ---- jobs: a ceiling, never a grant, never part of the fingerprint ---------------------------------------

def job_with(sched, *names):
    return sched.create("n", "p", "every 1h", tools=[f"{SRC}/{n}" for n in names])


def test_changing_a_setting_never_changes_a_jobs_fingerprint_or_record(tmp_path, fake):
    perms, catalog, sched = rig(tmp_path, fake)
    job = job_with(sched, "get_file", "create_frame")
    before, record = fingerprint(job), json.dumps(job["tools"], sort_keys=True)
    for change in ({"tools": {"get_file": BLOCKED}}, {"groups": {"reads": ALLOW}}, {"tools": {"create_frame": ALLOW}}, {"groups": {"changes": BLOCKED}}):
        perms.update(SRC, LABELS, groups=change.get("groups"), tools=change.get("tools"))
        again = sched.book.get(job["id"])
        assert fingerprint(again) == before and json.dumps(again["tools"], sort_keys=True) == record


def test_a_blocked_tool_is_left_out_of_a_run_and_noted_and_the_rest_goes_on(tmp_path, fake):
    perms, catalog, sched = rig(tmp_path, fake)
    job = job_with(sched, "get_file", "create_frame")
    perms.update(SRC, LABELS, tools={"create_frame": BLOCKED})
    run = prepare_run(sched.book.get(job["id"]), catalog)
    assert [t["function"]["name"] for t in run.tools] == ["notes__get_file"]
    (note,) = run.unavailable
    assert note["tool"] == "create_frame" and note["reason"] == "'create_frame' is blocked in Connectors"
    assert any("create_frame" in p and "blocked" in p for p in run.prompts)
    assert run.call("notes__get_file", {"id": "1"}, {})[1] is True  # the allowed tool still runs
    assert run.call("notes__create_frame", {"name": "x"}, {})[1] is False and not [c for c in fake.calls if c["name"] == "create_frame"]


def test_a_tool_blocked_while_a_run_is_going_is_refused_at_the_call(tmp_path, fake):
    perms, catalog, sched = rig(tmp_path, fake)
    job = job_with(sched, "get_file")
    run = prepare_run(sched.book.get(job["id"]), catalog)
    perms.update(SRC, LABELS, tools={"get_file": BLOCKED})
    text, ok = run.call("notes__get_file", {"id": "1"}, {})
    assert ok is False and text == "'get_file' is blocked in Connectors, so it cannot be used." and not fake.calls


def test_always_allow_never_gives_a_job_a_tool_it_was_not_approved_for(tmp_path, fake):
    perms, catalog, sched = rig(tmp_path, fake)
    job = job_with(sched, "get_file")
    perms.update(SRC, LABELS, groups={"reads": ALLOW, "changes": ALLOW})
    run = prepare_run(sched.book.get(job["id"]), catalog)
    assert [t["function"]["name"] for t in run.tools] == ["notes__get_file"]
    assert run.call("notes__create_frame", {"name": "x"}, {})[0].startswith("Unknown tool")


def test_a_blocked_tool_cannot_be_given_to_a_task_and_is_not_suggested(tmp_path, fake):
    perms, catalog, sched = rig(tmp_path, fake)
    perms.update(SRC, LABELS, tools={"create_frame": BLOCKED})
    with pytest.raises(Exception, match="blocked in Connectors"):
        job_with(sched, "create_frame")
    names = [t["name"] for g in catalog.suggest("create a frame get a file")["matches"] for t in g["tools"]]
    assert "create_frame" not in names and "get_file" in names
    listed = {t["name"]: t["blocked"] for t in catalog.tools_payload(SRC)["tools"]}
    assert listed["create_frame"] is True and listed["get_file"] is False


def test_the_older_connector_list_obeys_blocks_too(tmp_path):
    perms = ConnectorPermissions(tmp_path / "p.json")
    runner = AgentRunner("http://127.0.0.1:1", permissions=perms)
    grants = [{"connector": "memory"}]
    every = {t["function"]["name"] for t in runner.tools(grants)}
    assert "update_notes" in every
    owners = runner.plan(grants)[1]
    label = "yes" if owners["update_notes"].read_only else "no"
    perms.update("memory", {"update_notes": label}, tools={"update_notes": BLOCKED})
    assert "update_notes" not in {t["function"]["name"] for t in runner.tools(grants)}
    state = {"access": grants}
    text, ok = runner.call_tool("update_notes", {"text": "x"}, state)
    assert ok is False and "blocked in Connectors" in text
    assert [n["tool"] for n in runner.blocked_notes(grants)] == ["update_notes"]
