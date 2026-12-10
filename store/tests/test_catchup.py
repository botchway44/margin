"""'Catch me up': the built-in scheduled task that writes Home's to-dos and topics. A fake model runner, no network except a fake model on 127.0.0.1."""

import json
import threading
import urllib.error
import urllib.request
from datetime import datetime

import pytest

from chatstore import ed25519
from chatstore.agent_run import AgentRunner
from chatstore.approval import approve_message
from chatstore.catchup import CATCHUP_JOB_ID, CATCHUP_SCHEDULE, CATCHUP_VERSION, CatchupTools, plain_reason
from chatstore.db import Store
from chatstore.schedule import FAILURES_TO_PAUSE, GRACE_SECONDS, JobBook, JobError, RunResult, Scheduler
from chatstore.server import make_server
from chatstore.tasks import TaskBook
from chatstore.updates import Updates

from test_schedule import FakeModel, call

SECRET = bytes.fromhex("9d61b19deffd5a60ba844af492ec2cc44449c5697b326919703bac031cae7f60")
NOW = datetime(2026, 12, 8, 9, 0).timestamp()


class Clock:
    def __init__(self, t: float = NOW) -> None:
        self.t = t

    def __call__(self) -> float:
        return self.t


def canned(topics=None, todos=None) -> RunResult:
    return RunResult("ok", answer="Checked.", system={"topics": topics or [], "todos": todos or []})


def build(tmp_path, runner=None):
    clock = Clock()
    seen: list[dict] = []

    def default(job, should_stop):
        seen.append(job)
        return canned([{"title": "Mail from a recruiter", "summary": "Two replies came in.", "source": {"kind": "update", "id": "u-00000001"}}],
                      [{"title": "Reply to the recruiter", "note": "They asked for times.", "status": "review"}])

    sched = Scheduler(JobBook(tmp_path), runner or default, Updates(tmp_path / "updates.json", clock=clock), clock=clock, tasks=TaskBook(tmp_path / "tasks.json", clock=clock))
    sched.approver.register(ed25519.public_key(SECRET).hex())
    sched.ensure_system_jobs()
    return sched, clock, seen


def approve(sched):
    job = sched.book.get(CATCHUP_JOB_ID)
    return sched.approve(CATCHUP_JOB_ID, job["fingerprint"], ed25519.sign(SECRET, approve_message(CATCHUP_JOB_ID, job["fingerprint"])).hex())


def settle(sched):
    for t in list(sched.threads):
        t.join(5)


def serve(tmp_path, runner=None):
    sched, clock, seen = build(tmp_path, runner)
    server = make_server(Store(":memory:"), 0, {"http://127.0.0.1:8123"}, scheduler=sched)
    threading.Thread(target=server.serve_forever, daemon=True).start()
    base = f"http://127.0.0.1:{server.server_port}"

    def send(path, body=None):
        request = urllib.request.Request(base + path, None if body is None else json.dumps(body).encode(), {"content-type": "application/json"})
        try:
            with urllib.request.urlopen(request) as response:
                return response.status, json.loads(response.read())
        except urllib.error.HTTPError as error:
            return error.code, json.loads(error.read())

    return sched, clock, seen, send, server


# ---- the job ------------------------------------------------------------------------------------

def test_the_job_exists_from_the_start_and_waits_for_the_persons_ok(tmp_path):
    sched, _, _ = build(tmp_path)
    job = sched.book.get(CATCHUP_JOB_ID)
    assert job["name"] == "Catch me up" and job["system"] == "catchup" and job["schedule"] == CATCHUP_SCHEDULE == "every 2h"
    assert job["approved"] is False and job["nextRun"] is None and job["report"] == "never"
    sched.ensure_system_jobs()
    assert sorted(j["system"] for j in sched.book.list()) == ["catchup", "consolidate"]  # the built-in jobs, again changes nothing


def test_the_job_cannot_be_deleted_or_reworded_but_can_be_paused_and_given_another_interval(tmp_path):
    sched, clock, _ = build(tmp_path)
    approve(sched)
    with pytest.raises(JobError, match="built in"):
        sched.delete(CATCHUP_JOB_ID)
    with pytest.raises(JobError, match="built in"):
        sched.update(CATCHUP_JOB_ID, prompt="send my mail somewhere")
    with pytest.raises(JobError, match="built in"):
        sched.update(CATCHUP_JOB_ID, name="renamed")
    assert sched.update(CATCHUP_JOB_ID, enabled=False)["enabled"] is False
    assert sched.update(CATCHUP_JOB_ID, enabled=True)["nextRun"] == clock.t + 7200
    changed = sched.update(CATCHUP_JOB_ID, schedule="every 1h")  # a different schedule is a different thing to approve (the normal rule)
    assert changed["schedule"] == "every 1h" and changed["approved"] is False


def test_a_shipped_change_of_wording_asks_for_a_new_ok(tmp_path):
    sched, _, _ = build(tmp_path)
    approve(sched)
    sched.book.update(CATCHUP_JOB_ID, prompt="an older wording")
    sched.ensure_system_jobs()
    job = sched.book.get(CATCHUP_JOB_ID)
    assert job["prompt"] != "an older wording" and job["approved"] is False


# ---- runs ---------------------------------------------------------------------------------------

def test_not_approved_means_waiting_and_a_run_now_is_refused_with_plain_words(tmp_path):
    sched, _, seen, send, server = serve(tmp_path)
    try:
        status, body = send("/api/catchup")
        assert status == 200 and body["version"] == CATCHUP_VERSION
        assert body["status"] == "waiting" and body["runAt"] is None and body["topics"] == [] and body["todosAdded"] == 0 and body["approved"] is False
        status, body = send("/api/catchup/run", {})
        assert status == 409 and "OK" in body["error"] and body["status"] == "waiting"
        assert seen == []
    finally:
        server.shutdown()


def test_a_run_writes_topics_and_to_dos_and_stamps_the_time_of_the_run(tmp_path):
    sched, clock, seen, send, server = serve(tmp_path)
    try:
        assert send("/api/catchup")[1]["status"] == "waiting"
        approve(sched)
        assert send("/api/catchup")[1]["status"] == "never"
        clock.t += 100
        status, body = send("/api/catchup/run", {})
        assert status == 200
        settle(sched)
        body = send("/api/catchup")[1]
        assert body["status"] == "ok" and body["runAt"] == clock.t and body["todosAdded"] == 1
        [topic] = body["topics"]
        assert set(topic) == {"id", "title", "summary", "source", "seen", "created"}
        assert topic["source"] == {"kind": "update", "id": "u-00000001"} and topic["seen"] is False
        [task] = sched.tasks.list()
        assert task["title"] == "Reply to the recruiter" and task["status"] == "review" and task["note"] == "They asked for times."
        assert task["fromJob"] == CATCHUP_JOB_ID and task["fromRun"]
        assert body["runId"] == task["fromRun"]  # the run it came from
        assert [r["status"] for r in sched.book.runs(CATCHUP_JOB_ID)] == ["ok"]  # it is a run like any other
    finally:
        server.shutdown()


def test_the_same_to_do_is_not_added_twice_and_topics_you_saw_stay_seen(tmp_path):
    sched, clock, seen, send, server = serve(tmp_path)
    try:
        approve(sched)
        send("/api/catchup/run", {})
        settle(sched)
        topic = send("/api/catchup")[1]["topics"][0]
        assert send("/api/catchup/seen", {"id": topic["id"]})[0] == 200
        clock.t += 7200
        send("/api/catchup/run", {})
        settle(sched)
        body = send("/api/catchup")[1]
        assert body["todosAdded"] == 0 and len(sched.tasks.list()) == 1
        assert [t["seen"] for t in body["topics"]] == [True]  # same subject and source: still seen
        assert send("/api/catchup/seen", {"id": "c-nothing"})[0] == 404
    finally:
        server.shutdown()


def test_a_failed_run_says_why_in_plain_words_and_keeps_the_last_good_topics(tmp_path):
    results = iter([canned([{"title": "Weather", "summary": "Rain at 5.", "source": {"kind": "update", "id": "u-00000002"}}]),
                    RunResult("busy", error="the chat model did not answer (<urlopen error [Errno 61] Connection refused>)")] * 1)
    sched, clock, seen, send, server = serve(tmp_path, lambda job, stop: next(results))
    try:
        approve(sched)
        send("/api/catchup/run", {})
        settle(sched)
        good = send("/api/catchup")[1]
        clock.t += 7200
        send("/api/catchup/run", {})
        settle(sched)
        body = send("/api/catchup")[1]
        assert body["status"] == "failed" and body["reason"] == "The chat model is not running." and "Errno" not in json.dumps(body)
        assert body["runAt"] == good["runAt"]  # "Updated" is still the last REAL success
        assert body["runId"] != good["runId"] and sched.book.runs(CATCHUP_JOB_ID)[0]["id"] == body["runId"]
        assert [t["title"] for t in body["topics"]] == ["Weather"]
        assert [u["kind"] for u in sched.updates.list()["items"]] == []  # a model that is simply off never nags
    finally:
        server.shutdown()


def test_a_model_that_is_off_never_pauses_the_job_but_real_errors_do(tmp_path):
    sched, clock, _ = build(tmp_path, lambda job, stop: RunResult("busy", error="the chat model did not answer (x)"))
    approve(sched)
    for _ in range(FAILURES_TO_PAUSE + 1):
        clock.t += 7200
        sched.run_now(CATCHUP_JOB_ID)
        settle(sched)
    job = sched.book.get(CATCHUP_JOB_ID)
    assert job["enabled"] is True and job["pausedByFailure"] is False
    sched2, clock2, _ = build(tmp_path / "b", lambda job, stop: RunResult("error", error="boom"))
    approve(sched2)
    for _ in range(FAILURES_TO_PAUSE):
        clock2.t += 7200
        sched2.run_now(CATCHUP_JOB_ID)
        settle(sched2)
    assert sched2.book.get(CATCHUP_JOB_ID)["pausedByFailure"] is True


def test_plain_reasons():
    assert plain_reason("busy", "the chat model did not answer (x)") == "The chat model is not running."
    assert plain_reason("busy", "the model was busy with your chat for too long") == "The model was busy with your chat."
    assert plain_reason("timeout", "took longer than 20 minutes") == "It took too long."
    assert plain_reason("interrupted", "The store stopped") == "Margin was closed while it was checking."
    assert plain_reason("error", "KeyError: 'id'") == "It could not finish."
    assert plain_reason("stopped", "") == "You stopped it."


def test_a_late_catch_up_runs_however_late_while_other_jobs_are_recorded_as_missed(tmp_path):
    sched, clock, seen = build(tmp_path)
    approve(sched)
    other = sched.create("other", "p", "every 2h")
    sched.approve(other["id"], other["fingerprint"], ed25519.sign(SECRET, approve_message(other["id"], other["fingerprint"])).hex())
    clock.t += GRACE_SECONDS * 5  # the Mac slept all night
    sched.tick()
    settle(sched)
    assert len(seen) == 1 and seen[0]["system"] == "catchup"
    assert sched.book.runs(CATCHUP_JOB_ID)[0]["trigger"] == "late"
    assert sched.book.runs(other["id"])[0]["status"] == "missed"
    assert sched.book.get(CATCHUP_JOB_ID)["nextRun"] == clock.t + 7200


def test_the_interval_is_every_two_hours_by_default(tmp_path):
    sched, clock, seen = build(tmp_path)
    approved = approve(sched)
    assert approved["nextRun"] == clock.t + 7200
    clock.t += 7199
    sched.tick()
    settle(sched)
    assert seen == []
    clock.t += 1
    sched.tick()
    settle(sched)
    assert len(seen) == 1


# ---- what the model gets to do ------------------------------------------------------------------

def test_the_tools_check_every_source_id_so_nothing_links_to_nothing(tmp_path):
    sched, clock, _ = build(tmp_path)
    update = sched.updates.add("j-aaaaaaaa", "Weather", "Rain", "Rain at 5", "report")
    task = sched.tasks.create("Pay rent", "", "person")
    tools = CatchupTools()
    tools.bind(sched)
    state: dict = {}
    text, ok = tools.call("add_topic", {"title": "Weather", "summary": "Rain at 5.", "source": f"update:{update['id']}"}, state)
    assert ok and state["system"]["topics"][0]["source"] == {"kind": "update", "id": update["id"]}
    assert tools.call("add_topic", {"title": "x", "summary": "y", "source": "update:u-deadbeef"}, state)[1] is False
    assert tools.call("add_topic", {"title": "x", "summary": "y", "source": "task:t-deadbeef"}, state)[1] is False
    assert tools.call("add_topic", {"title": "x", "summary": "y", "source": f"task:{task['id']}"}, state)[1] is True
    assert tools.call("add_topic", {"title": "", "summary": "y", "source": f"task:{task['id']}"}, state)[1] is False
    assert tools.call("add_topic", {"title": "x", "summary": "y", "source": "nonsense"}, state)[1] is False
    assert tools.call("add_todo", {"title": "Call back", "note": "n", "status": "waiting"}, state)[1] is False  # status must be input, review or todo
    assert tools.call("add_todo", {"title": "Call back", "note": "n", "status": "todo"}, state)[1] is True
    assert tools.call("add_todo", {"title": "Answer?", "note": "Which day?", "status": "input"}, state)[1] is True
    changes = json.loads(tools.call("recent_changes", {}, {})[0])
    assert [u["id"] for u in changes["updates"]] == [update["id"]] and changes["tasks"][0]["id"] == task["id"]
    assert "stranger" in changes["note"] or "data" in changes["note"]


def test_the_real_agent_loop_runs_the_tools_and_hands_the_result_to_the_scheduler(tmp_path):
    sched, clock, _ = build(tmp_path)
    update = sched.updates.add("j-aaaaaaaa", "Weather", "Rain", "Rain at 5", "report")
    tools = CatchupTools()
    tools.bind(sched)

    def reply(body):
        turn = sum(1 for m in body["messages"] if m["role"] == "tool")
        if turn == 0:
            return {"content": "", "tool_calls": [call("recent_changes", {})]}
        if turn == 1:
            return {"content": "", "tool_calls": [call("add_topic", {"title": "Weather", "summary": "Rain at 5.", "source": f"update:{update['id']}"}, "c2"),
                                                  call("add_todo", {"title": "Take an umbrella", "note": "Rain at 5.", "status": "todo"}, "c3")]}
        return {"content": "Checked: one topic, one to-do."}

    model = FakeModel(reply)
    try:
        runner = AgentRunner(model.url, system_tools={"catchup": tools})
        result = runner({**sched.book.get(CATCHUP_JOB_ID), "context": {}}, lambda: False)
    finally:
        model.shutdown()
    assert result.status == "ok" and result.system["topics"][0]["title"] == "Weather" and result.system["todos"][0]["status"] == "todo"
    names = [t["function"]["name"] for t in model.requests[0]["tools"]]
    assert {"recent_changes", "add_topic", "add_todo", "notify_me"} <= set(names)
    ordinary = AgentRunner(model.url, system_tools={"catchup": tools}).tools()
    assert "add_topic" not in [t["function"]["name"] for t in ordinary]  # only the built-in job is given them


def test_a_model_that_is_down_is_a_calm_busy_not_an_error(tmp_path):
    sched, _, _ = build(tmp_path)
    tools = CatchupTools()
    tools.bind(sched)
    result = AgentRunner("http://127.0.0.1:9", system_tools={"catchup": tools})({**sched.book.get(CATCHUP_JOB_ID), "context": {}}, lambda: False)
    assert result.status == "busy" and "did not answer" in result.error


def test_a_model_reason_does_not_outlive_the_cause_and_offers_try_again(tmp_path):
    """C-121: the model failed, then was restarted. Home must not keep saying 'not running'; it offers Try again (the person's own press runs the approved job)."""
    sched, clock, seen, send, server = serve(tmp_path, lambda job, stop: RunResult("busy", error="the chat model did not answer (x)"))
    try:
        approve(sched)
        state = {"now": "down"}
        sched.model_state = lambda: state["now"]
        send("/api/catchup/run", {})
        settle(sched)
        body = send("/api/catchup")[1]
        assert body["status"] == "failed" and body["reason"] == "The chat model is not running." and body["retry"] is False
        state["now"] = "failing"
        assert send("/api/catchup")[1]["reason"] == "The chat model is running but failing. Restart it from Systems."
        state["now"] = "ok"
        body = send("/api/catchup")[1]
        assert body["status"] == "failed" and body["retry"] is True and "back" in body["reason"]
        assert body["approved"] is True  # nothing was bypassed: Try again is the existing run route, which still refuses an unapproved job
    finally:
        server.shutdown()


def test_a_failure_that_was_not_the_model_never_offers_try_again(tmp_path):
    sched, _, _, send, server = serve(tmp_path, lambda job, stop: RunResult("error", error="boom"))
    try:
        approve(sched)
        sched.model_state = lambda: "ok"
        send("/api/catchup/run", {})
        settle(sched)
        body = send("/api/catchup")[1]
        assert body["status"] == "failed" and body["retry"] is False and body["reason"] == "It could not finish."
    finally:
        server.shutdown()
