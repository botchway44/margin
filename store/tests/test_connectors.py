"""Connectors: what a scheduled task may be given access to. The registry, the approval signature (it must not change for
existing jobs), a second made-up connector proving a new one needs no change to the generic code, and memory between runs."""

import json
import re
import threading
import urllib.error
import urllib.request
from pathlib import Path

import pytest

from chatstore import ed25519
from chatstore.agent_run import AgentRunner
from chatstore.approval import approve_message
from chatstore.connectors import Account, Connector, ConnectorError, default_registry, tool_definition
from chatstore.db import Store
from chatstore.schedule import JobBook, JobError, Scheduler, fingerprint
from chatstore.server import make_server
from chatstore.updates import Updates

from test_schedule import SECRET, Clock, FakeBrowser, FakeModel, FakeSandbox, call, settle, yes

HERE = Path(__file__).parent
SRC = HERE.parent / "src" / "chatstore"


# ---- the approval signature does not change for jobs that already exist ---------------------------

def test_fingerprints_of_older_jobs_are_byte_for_byte_what_the_old_code_made():
    """fingerprint-compat.json was made by the code BEFORE connectors existed, from jobs with signedIn / googleAccounts."""
    vectors = json.loads((HERE / "fingerprint-compat.json").read_text())
    assert len(vectors) >= 15
    registry = default_registry()
    for item in vectors:
        assert fingerprint(item["job"]) == item["fingerprint"], item["job"]
        assert registry.fingerprint(item["job"]) == item["fingerprint"]


def test_the_same_jobs_written_as_grants_have_the_same_fingerprint():
    base = {"name": "n", "prompt": "p", "schedule": "every 1h"}
    old = fingerprint({**base, "signedIn": True, "googleAccounts": ["b@y.com", "a@x.com"]})
    new = fingerprint({**base, "access": [{"connector": "web"}, {"connector": "sandbox"}, {"connector": "signed_in_browser"}, {"connector": "google", "accounts": ["a@x.com", "b@y.com"]}]})
    only = fingerprint({**base, "access": [{"connector": "signed_in_browser"}, {"connector": "google", "accounts": ["a@x.com", "b@y.com"]}]})
    assert old == new
    assert only != new  # Google no longer switches web and sandbox off (the person decided mixing is always allowed): leaving them out is a different task
    assert fingerprint({**base, "access": [{"connector": "web"}, {"connector": "sandbox"}]}) == fingerprint(base)


def test_what_is_new_changes_the_fingerprint_and_the_order_you_list_it_in_does_not():
    base = {"name": "n", "prompt": "p", "schedule": "every 1h"}
    plain = fingerprint(base)
    assert fingerprint({**base, "access": [{"connector": "web"}, {"connector": "sandbox"}, {"connector": "memory"}]}) != plain
    assert fingerprint({**base, "access": [{"connector": "web"}]}) != plain  # no sandbox is a different job
    assert fingerprint({**base, "access": [{"connector": "memory"}, {"connector": "sandbox"}, {"connector": "web"}]}) == fingerprint({**base, "access": [{"connector": "web"}, {"connector": "sandbox"}, {"connector": "memory"}]})


def test_a_job_file_from_before_connectors_is_read_as_grants_and_stays_approved(tmp_path):
    clock = Clock()
    old = Scheduler(JobBook(tmp_path), lambda job, stop: None, Updates(tmp_path / "updates.json", clock=clock), clock=clock)
    old.approver.register(ed25519.public_key(SECRET).hex())
    job = yes(old, old.create("m", "check", "every 1h", legacy={"googleAccounts": ["a@x.com"]})["id"])
    raw = json.loads((tmp_path / "jobs.json").read_text())
    # rewrite the file the way the old version kept it
    raw[0].pop("access")
    raw[0]["googleAccounts"] = ["a@x.com"]
    raw[0]["signedIn"] = False
    (tmp_path / "jobs.json").write_text(json.dumps(raw))
    fresh = Scheduler(JobBook(tmp_path), lambda job, stop: None, Updates(tmp_path / "updates2.json", clock=clock), clock=clock)
    fresh.approver = old.approver
    read = fresh.book.get(job["id"])
    assert "googleAccounts" not in read and "signedIn" not in read
    assert {"connector": "google", "accounts": ["a@x.com"]} in read["access"]
    assert fresh._ok(read) is True  # the approval survives the move


# ---- the registry ---------------------------------------------------------------------------------

def test_the_registry_checks_grants_and_says_why():
    registry = default_registry()
    assert [c.id for c in registry.all()][:2] == ["web", "sandbox"]
    assert registry.clean([{"connector": "memory"}, {"connector": "web"}]) == [{"connector": "web"}, {"connector": "memory"}]
    assert registry.clean([{"connector": "google", "accounts": ["B@y.com", "a@x.com", "a@x.com"]}]) == [{"connector": "google", "accounts": ["a@x.com", "b@y.com"]}]
    assert registry.clean([{"connector": "google", "accounts": []}]) == []  # a connector with accounts and no account is no access
    for bad, words in (("x", "list"), ([{"connector": "nope"}], "unknown connector"), ([{"x": 1}], "connector id"), ([{"connector": "google", "accounts": "a"}], "list"),
                       ([{"connector": "google", "accounts": [f"u{i}@x.com" for i in range(6)]}], "at most 5")):
        with pytest.raises(ConnectorError, match=words):
            registry.clean(bad)


def test_the_registry_is_described_for_the_app():
    registry = default_registry()
    by_id = {c["id"]: c for c in registry.describe()}
    assert set(by_id) == {"web", "sandbox", "signed_in_browser", "google", "memory", "board"}
    assert by_id["web"]["default"] is True and by_id["memory"]["default"] is False
    assert by_id["google"]["hasAccounts"] is True and by_id["google"]["setupNeeded"]  # no Google service wired: it says it is not set up
    assert by_id["google"]["excludes"] == []  # mixing private data with outside tools is always allowed (see test_privacy.py)
    assert all(c["description"] and isinstance(c["readOnly"], bool) for c in by_id.values())


def test_the_generic_code_names_no_connector():
    for name in ("schedule.py", "agent_run.py"):
        text = (SRC / name).read_text()
        assert not re.search(r"google|signedIn|signed_in|gmail", text, re.I), name


# ---- a second, made-up connector: no change to schedule.py, agent_run.py, server.py or the app -----

class Notes(Connector):
    id = "notes"
    label = "Notebooks"
    description = "Reads the notebooks you tick."
    has_accounts = True
    excludes = ("sandbox",)
    keywords = ("notebook",)

    def __init__(self):
        self.books = {"work": "ship the report", "home": "buy milk"}

    def accounts(self):
        return [Account(name, name.title(), "plain text notes") for name in sorted(self.books)]

    def tools(self):
        return [tool_definition("notes_read", "Read one notebook.", {"notebook": {"type": "string"}}, ["notebook"])]

    def prompt(self, grant, job):
        return f"You may read these notebooks: {', '.join(grant['accounts'])}."

    def run_tool(self, name, args, grant, state):
        book = str(args.get("notebook", ""))
        if book not in grant["accounts"]:
            raise ConnectorError(f"{book} is not one this job may read")
        return self.books[book], True


def notes_scheduler(tmp_path, model_url):
    clock = Clock()
    registry = default_registry(sandbox=FakeSandbox(), headless=FakeBrowser(), extra=(Notes(),))
    sched = Scheduler(JobBook(tmp_path, registry), AgentRunner(model_url, connectors=registry), Updates(tmp_path / "updates.json", clock=clock), clock=clock)
    sched.approver.register(ed25519.public_key(SECRET).hex())
    return sched, clock


def test_a_new_connector_works_from_create_to_run_with_no_change_to_generic_code(tmp_path):
    model = FakeModel([{"content": "", "tool_calls": [call("notes_read", {"notebook": "work"}, "1"), call("notes_read", {"notebook": "home"}, "2"), call("sandbox_run", {"command": "ls"}, "3")]},
                       {"content": "read it"}])
    sched, clock = notes_scheduler(tmp_path, model.url)
    try:
        job = sched.create("n", "summarise my work notebook", "every 1h", access=[{"connector": "web"}, {"connector": "sandbox"}, {"connector": "notes", "accounts": ["work"]}])
        assert job["access"][-1] == {"connector": "notes", "accounts": ["work"]}
        plain = sched.create("n2", "summarise my work notebook", "every 1h")
        assert job["fingerprint"] != plain["fingerprint"]  # the grant is part of what the person approves
        with pytest.raises(JobError, match="unknown connector"):
            sched.create("x", "p", "every 1h", access=[{"connector": "ghost"}])
        yes(sched, job["id"])
        widened = sched.update(job["id"], access=[{"connector": "web"}, {"connector": "sandbox"}, {"connector": "notes", "accounts": ["home", "work"]}])
        assert widened["approved"] is False  # more access is a new yes
        yes(sched, job["id"])
        assert sched.update(job["id"], access=[{"connector": "web"}, {"connector": "sandbox"}, {"connector": "notes", "accounts": ["home", "work"]}])["approved"] is True
        # narrow it to work only and run
        sched.update(job["id"], access=[{"connector": "web"}, {"connector": "sandbox"}, {"connector": "notes", "accounts": ["work"]}])
        yes(sched, job["id"])
        sched.run_now(job["id"])
        settle(sched)
        run = sched.book.runs(job["id"], 1, full=True)[0]
        ok, refused, no_sandbox = run["steps"]
        assert ok["ok"] == "True" and "ship the report" in ok["result"]
        assert refused["ok"] == "False" and "not one this job may read" in refused["result"] and "buy milk" not in refused["result"]
        assert no_sandbox["ok"] == "False" and "switches off Sandbox" in no_sandbox["result"]  # declared by the connector, enforced generically
        names = {t["function"]["name"] for t in model.requests[0]["tools"]}
        assert "notes_read" in names and "sandbox_run" not in names and "browser_open" in names
        assert "You may read these notebooks: work." in model.requests[0]["messages"][0]["content"]
    finally:
        model.shutdown()


def test_the_http_api_lists_connectors_and_takes_grants_and_the_old_fields(tmp_path):
    model = FakeModel([])
    sched, _clock = notes_scheduler(tmp_path, model.url)
    server = make_server(Store(":memory:"), 0, {"http://127.0.0.1:8123"}, scheduler=sched)
    threading.Thread(target=server.serve_forever, daemon=True).start()
    base = f"http://127.0.0.1:{server.server_port}"

    def send(path, body=None):
        request = urllib.request.Request(base + path, json.dumps(body).encode() if body is not None else None, {"content-type": "application/json"} if body is not None else {})
        try:
            with urllib.request.urlopen(request, timeout=10) as response:
                return response.status, json.loads(response.read())
        except urllib.error.HTTPError as error:
            return error.code, json.loads(error.read())

    try:
        status, data = send("/api/connectors")
        assert status == 200 and [c["id"] for c in data["connectors"]] == ["web", "sandbox", "signed_in_browser", "google", "memory", "board", "notes"]
        notes = data["connectors"][-1]
        assert notes["accounts"][0] == {"id": "home", "label": "Home", "description": "plain text notes", "ok": True, "note": ""}
        job = send("/api/schedule/create", {"name": "a", "prompt": "p", "schedule": "every 1h", "access": [{"connector": "notes", "accounts": ["work"]}]})[1]["job"]
        assert job["access"] == [{"connector": "notes", "accounts": ["work"]}]
        old = send("/api/schedule/create", {"name": "b", "prompt": "p", "schedule": "every 1h", "signedIn": True})[1]["job"]  # an older app's request still works
        assert [g["connector"] for g in old["access"]] == ["web", "sandbox", "signed_in_browser"] and "signedIn" not in old
        assert send("/api/schedule/create", {"name": "c", "prompt": "p", "schedule": "every 1h", "access": "all"})[0] == 400
    finally:
        server.shutdown()
        model.shutdown()


# ---- memory between runs, for a job that has nothing to do with Google ------------------------------

def test_a_morning_job_search_remembers_its_last_report_and_notes_and_has_no_google_anywhere(tmp_path):
    replies = [
        {"content": "", "tool_calls": [call("browser_open", {"url": "jobs.example/search?q=developer"}, "1"), call("update_notes", {"text": "reported: Acme developer"}, "2")]},
        {"content": "New listing: Acme developer."},
        {"content": "No new listings since Acme developer."},
    ]
    model = FakeModel(replies)
    clock = Clock()
    registry = default_registry(sandbox=FakeSandbox(), headless=FakeBrowser())
    sched = Scheduler(JobBook(tmp_path, registry), AgentRunner(model.url, connectors=registry), Updates(tmp_path / "updates.json", clock=clock), clock=clock)
    sched.approver.register(ed25519.public_key(SECRET).hex())
    try:
        job = sched.create("check job applications", "check for job applications every morning and tell me about new ones", "0 8 * * *",
                           access=[{"connector": "web"}, {"connector": "memory"}])
        yes(sched, job["id"])
        sched.run_now(job["id"])
        settle(sched)
        clock.t += 3600
        sched.run_now(job["id"])
        settle(sched)
        first, second = model.requests[0], model.requests[2]
        assert "This job has memory" in first["messages"][0]["content"] and "There was no earlier run" in first["messages"][0]["content"]
        system = second["messages"][0]["content"]
        assert "New listing: Acme developer." in system and "reported: Acme developer" in system  # run 1's report and notes
        assert (tmp_path / "notes" / f"{job['id']}.txt").read_text() == "reported: Acme developer"
        for request in (first, second):
            blob = json.dumps(request["messages"][0]["content"]) + json.dumps(request["tools"])
            assert not re.search(r"google|gmail", blob, re.I)
            names = {t["function"]["name"] for t in request["tools"]}
            assert "update_notes" in names and "browser_open" in names and "sandbox_run" not in names  # only what was granted
        sched.delete(job["id"])
        assert not (tmp_path / "notes" / f"{job['id']}.txt").exists()
    finally:
        model.shutdown()


def test_notes_are_capped_and_a_job_without_memory_has_no_notes_tool(tmp_path):
    model = FakeModel([{"content": "", "tool_calls": [call("update_notes", {"text": "x" * 5000}, "1")]}, {"content": "done"}])
    registry = default_registry(sandbox=FakeSandbox(), headless=FakeBrowser())
    runner = AgentRunner(model.url, connectors=registry)
    try:
        result = runner({"id": "j-00000001", "name": "j", "prompt": "p", "access": [{"connector": "memory"}], "context": {"home": str(tmp_path), "previous": None}}, lambda: False)
        assert result.steps[0]["ok"] is False and "under 4000" in result.steps[0]["result"]
        assert not (tmp_path / "notes").exists()
        assert "update_notes" not in {t["function"]["name"] for t in runner.tools()}
    finally:
        model.shutdown()


# ---- shared with the desktop app (it signs what it shows, so it computes the same thing itself) ----

def test_the_shared_grant_vectors_and_registry_description_match_the_registry():
    """desktop/test checks its own fingerprint code against these two files; this keeps them from drifting from the store."""
    for item in json.loads((HERE / "fingerprint-grants.json").read_text()):
        assert fingerprint(item["job"]) == item["fingerprint"], item["job"]["access"]
    assert json.loads((HERE / "connectors-describe.json").read_text()) == default_registry().describe()
