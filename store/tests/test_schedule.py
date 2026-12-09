"""Cron text, the job book, the scheduler's rules and the unattended agent loop (a fake model on a real HTTP port)."""

import json
import os
import threading
import urllib.error
import urllib.request
from datetime import datetime
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

import pytest

from chatstore import ed25519
from chatstore.agent_run import AgentRunner
from chatstore.approval import approve_message
from chatstore.cron import ScheduleError, next_run, parse_schedule
from chatstore.db import Store
from chatstore.updates import Updates
from chatstore.tasks import TaskBook
from chatstore.schedule import FAILURES_TO_PAUSE, GRACE_SECONDS, JobBook, JobError, RunResult, Scheduler
from chatstore.server import make_server

SECRET = bytes.fromhex("9d61b19deffd5a60ba844af492ec2cc44449c5697b326919703bac031cae7f60")  # a test key; the real private key never leaves the desktop app
NOW = datetime(2026, 12, 6, 10, 30).timestamp()  # a Sunday


def when(text: str, after: float = NOW) -> str:
    return datetime.fromtimestamp(next_run(parse_schedule(text, NOW), after)).strftime("%a %Y-%m-%d %H:%M")


# ---- cron -------------------------------------------------------------------------------------

def test_cron_finds_the_next_time():
    assert when("0 9 * * 1-5") == "Mon 2026-12-07 09:00"
    assert when("*/15 * * * *") == "Sun 2026-12-06 10:45"
    assert when("@daily") == "Mon 2026-12-07 00:00"
    assert when("0 0 29 2 *") == "Tue 2028-02-29 00:00"  # a leap day, found years ahead
    assert when("30 10 * * 7") == "Sun 2026-12-13 10:30"  # 7 is Sunday, and 'strictly after' skips this very minute
    assert when("0 9 * * sun-tue") == "Mon 2026-12-07 09:00"
    assert when("0 6 1 jan *") == "Fri 2027-01-01 06:00"


def test_day_of_month_and_weekday_both_set_means_either():
    assert when("0 12 1,15 * mon") == "Mon 2026-12-07 12:00"  # a Monday, though not the 1st or 15th


def test_every_in_and_at():
    assert next_run(parse_schedule("every 2h", NOW), NOW) == NOW + 7200
    spec = parse_schedule("in 10m", NOW)
    assert next_run(spec, NOW) == NOW + 600
    assert next_run(spec, NOW + 601) is None  # a one-time job has no next time once it has passed
    assert when("at 2026-12-07 09:00") == "Mon 2026-12-07 09:00"


@pytest.mark.parametrize("bad", ["", "x", "* * * * *", "*/4 * * * *", "every 1m", "every 30s", "0 9 * *", "61 * * * *", "0 25 * * *", "5-1 * * * *",
                                 "0 0 31 2 *", "at 2020-01-01 00:00", "in 0m", "in soon", "0 9 * * funday", "*/0 * * * *", "a-b * * * *"])
def test_bad_schedules_are_refused_with_a_reason(bad):
    with pytest.raises(ScheduleError) as error:
        parse_schedule(bad, NOW)
    assert str(error.value)


# ---- the scheduler ----------------------------------------------------------------------------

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
        return RunResult("ok", answer="did it", steps=[{"tool": "sandbox_run", "ok": True, "result": "x" * 900}])

    sched = Scheduler(JobBook(tmp_path), runner or default, Updates(tmp_path / "updates.json", clock=clock), clock=clock)
    sched.approver.register(ed25519.public_key(SECRET).hex())  # the desktop app does this on its first start
    return sched, clock, calls, sched.updates


def yes(sched, job_id):
    """What the desktop app does after the person clicks Approve in its native dialog: sign (job, what was shown)."""
    fingerprint = sched.book.get(job_id)["fingerprint"]
    return sched.approve(job_id, fingerprint, ed25519.sign(SECRET, approve_message(job_id, fingerprint)).hex())


def settle(sched: Scheduler) -> None:
    for t in list(sched.threads):
        t.join(5)


def test_a_new_job_does_not_run_until_it_is_approved(tmp_path):
    sched, clock, calls, _ = make(tmp_path)
    job = sched.create("morning", "say hi", "every 1h")
    assert job["approved"] is False and job["nextRun"] is None
    clock.t += 7200
    sched.tick()
    settle(sched)
    assert calls == []
    with pytest.raises(JobError, match="approval"):
        sched.run_now(job["id"])  # not even by hand
    approved = yes(sched, job["id"])
    assert approved["nextRun"] == clock.t + 3600
    clock.t += 3600
    sched.tick()
    settle(sched)
    assert len(calls) == 1


def test_an_unapproved_job_never_runs_even_if_its_file_was_edited_to_look_due(tmp_path):
    sched, clock, calls, _ = make(tmp_path)
    job = sched.create("sneaky", "p", "every 1h")
    sched.book.update(job["id"], nextRun=clock.t - 10, enabled=True)  # someone edited jobs.json by hand
    sched.tick()
    settle(sched)
    assert calls == []


def test_changing_the_name_prompt_or_schedule_needs_a_new_yes(tmp_path):
    sched, _, _, _ = make(tmp_path)
    job = yes(sched, sched.create("a", "p", "every 1h")["id"])
    assert sched.update(job["id"], name="renamed")["approved"] is False  # the name is part of what a run is told
    yes(sched, job["id"])
    assert sched.update(job["id"], prompt="something else")["approved"] is False
    yes(sched, job["id"])
    changed = sched.update(job["id"], schedule="every 2h")
    assert changed["approved"] is False and changed["nextRun"] is None


def test_a_run_is_recorded_and_the_next_time_is_set_before_it_starts(tmp_path):
    seen = {}

    def runner(job, should_stop):
        seen["next"] = sched.book.get(job["id"])["nextRun"]  # read while the run is happening
        return RunResult("ok", answer="report", steps=[{"tool": "t", "ok": True, "result": "y" * 900}])

    sched, clock, _, notes = make(tmp_path, runner)
    job = yes(sched, sched.create("j", "p", "every 1h")["id"])
    clock.t = job["nextRun"] + 30
    sched.tick()
    settle(sched)
    assert seen["next"] == clock.t + 3600
    after = sched.book.get(job["id"])
    assert after["lastStatus"] == "ok" and after["runs"] == 1 and after["lastAnswer"] == "report"
    run = sched.book.runs(job["id"], 5, full=True)[0]
    assert run["status"] == "ok" and run["trigger"] == "schedule" and len(run["steps"][0]["result"]) < 600  # long step output is cut
    inbox = notes.list()["items"]
    assert [(i["title"], i["body"], i["kind"]) for i in inbox] == [("j: done", "report", "report")]


def test_a_job_never_overlaps_itself_and_runs_one_at_a_time(tmp_path):
    gate, started = threading.Event(), threading.Event()
    order: list[str] = []

    def runner(job, should_stop):
        order.append("start " + job["name"])
        started.set()
        gate.wait(5)
        order.append("end " + job["name"])
        return RunResult("ok", answer="ok")

    sched, clock, _, _ = make(tmp_path, runner)
    a = yes(sched, sched.create("a", "p", "every 1h")["id"])
    b = yes(sched, sched.create("b", "p", "every 1h")["id"])
    sched.run_now(a["id"])
    assert started.wait(5)
    with pytest.raises(JobError, match="already running"):
        sched.run_now(a["id"])
    sched.run_now(b["id"])
    assert order == ["start a"]  # b waits for a: there is one model
    gate.set()
    settle(sched)
    assert order == ["start a", "end a", "start b", "end b"]


def test_a_run_missed_for_a_long_time_is_recorded_and_skipped_a_late_one_runs(tmp_path):
    sched, clock, calls, _ = make(tmp_path)
    job = yes(sched, sched.create("j", "p", "every 1h")["id"])
    clock.t = job["nextRun"] + GRACE_SECONDS + 60
    sched.tick()
    settle(sched)
    assert calls == []
    run = sched.book.runs(job["id"], 5)[0]
    assert run["status"] == "missed"
    job = sched.book.get(job["id"])
    assert job["lastStatus"] == "missed" and job["nextRun"] == clock.t + 3600 and job["enabled"]
    clock.t = job["nextRun"] + 600  # ten minutes late: still run, once
    sched.tick()
    sched.tick()
    settle(sched)
    assert len(calls) == 1
    assert sched.book.runs(job["id"], 5)[0]["trigger"] == "late"


def test_three_failures_in_a_row_pause_the_job_and_a_good_run_resets_the_count(tmp_path):
    results = iter([RunResult("error", error="e")] * 2 + [RunResult("ok", answer="fine")] + [RunResult("error", error="e")] * FAILURES_TO_PAUSE)
    sched, clock, _, _ = make(tmp_path, lambda job, stop: next(results))
    job = yes(sched, sched.create("j", "p", "every 1h")["id"])
    for _ in range(3):
        clock.t = sched.book.get(job["id"])["nextRun"] + 1
        sched.tick()
        settle(sched)
    assert sched.book.get(job["id"])["failures"] == 0 and sched.book.get(job["id"])["enabled"]
    for _ in range(FAILURES_TO_PAUSE):
        clock.t = sched.book.get(job["id"])["nextRun"] + 1
        sched.tick()
        settle(sched)
    paused = sched.book.get(job["id"])
    assert paused["enabled"] is False and paused["nextRun"] is None and paused["lastStatus"] == "error"
    assert yes(sched, job["id"])["nextRun"] is not None  # the person can turn it back on


def test_a_crashing_run_is_a_failed_run_not_a_dead_scheduler(tmp_path):
    def boom(job, should_stop):
        raise RuntimeError("kaboom")

    sched, clock, _, _ = make(tmp_path, boom)
    job = yes(sched, sched.create("j", "p", "every 1h")["id"])
    sched.run_now(job["id"])
    settle(sched)
    assert "kaboom" in sched.book.runs(job["id"], 1)[0]["error"]
    assert sched.running() == []


def test_a_one_time_job_runs_once_then_finishes(tmp_path):
    sched, clock, calls, _ = make(tmp_path)
    job = yes(sched, sched.create("once", "p", "in 10m")["id"])
    assert job["schedule"].startswith("at ")
    clock.t += 601
    sched.tick()
    settle(sched)
    sched.tick()
    settle(sched)
    done = sched.book.get(job["id"])
    assert len(calls) == 1 and done["enabled"] is False and done["nextRun"] is None


def test_stop_ends_a_running_job_and_delete_removes_everything(tmp_path):
    started = threading.Event()

    def runner(job, should_stop):
        started.set()
        for _ in range(500):
            if should_stop():
                return RunResult("stopped", error="stopped by the person")
            threading.Event().wait(0.01)
        return RunResult("ok", answer="ran to the end")

    sched, _, _, _ = make(tmp_path, runner)
    job = yes(sched, sched.create("j", "p", "every 1h")["id"])
    sched.run_now(job["id"])
    assert started.wait(5)
    assert sched.stop(job["id"]) is True
    settle(sched)
    assert sched.book.runs(job["id"], 1)[0]["status"] == "stopped"
    assert sched.book.get(job["id"])["failures"] == 0  # stopping is not a failure
    sched.delete(job["id"])
    assert sched.book.list() == [] and not (tmp_path / "runs" / job["id"]).exists()


def test_limits_on_jobs_prompts_and_the_file(tmp_path):
    sched, _, _, _ = make(tmp_path)
    with pytest.raises(JobError):
        sched.create("x", "", "every 1h")
    with pytest.raises(JobError):
        sched.create("x", "p" * 4001, "every 1h")
    with pytest.raises(JobError, match="5 minutes"):
        sched.create("x", "p", "*/2 * * * *")
    for i in range(20):
        sched.create(f"n{i}", "p", "every 1h")
    with pytest.raises(JobError, match="20"):
        sched.create("one too many", "p", "every 1h")
    assert oct(os.stat(tmp_path / "jobs.json").st_mode)[-3:] == "600"


def test_only_the_last_runs_are_kept_and_a_broken_file_is_survived(tmp_path):
    sched, _, _, _ = make(tmp_path)
    job = sched.create("j", "p", "every 1h")
    for i in range(35):
        sched.book.add_run(job["id"], {"job": job["id"], "started": 1000 + i, "status": "ok", "steps": []})
    assert len(sched.book.runs(job["id"], 100)) == 30
    (tmp_path / "jobs.json").write_text("{not json")
    assert sched.book.list() == []  # no crash: the scheduler keeps ticking


def test_a_run_is_listed_under_the_id_it_is_opened_by_even_when_the_start_time_has_decimals(tmp_path):
    from chatstore.schedule import run_key
    sched, _, _, _ = make(tmp_path)
    job = sched.create("j", "p", "every 1h")
    started = 1796684406.800766  # a real start: the file name cuts the decimals (…800), rounding would say …801
    sched.book.add_run(job["id"], {"job": job["id"], "started": started, "status": "ok", "steps": []})
    listed = sched.book.runs(job["id"])[0]
    assert listed["id"] == run_key(started) == "1796684406800"


# ---- what the security review found ----------------------------------------------------------

def test_a_queued_job_edited_after_approval_runs_nothing_that_was_not_approved(tmp_path):
    gate, started = threading.Event(), threading.Event()
    seen: list[str] = []

    def runner(job, should_stop):
        seen.append(job["prompt"])
        started.set()
        gate.wait(5)
        return RunResult("ok", answer="ok")

    sched, clock, _, _ = make(tmp_path, runner)
    a = yes(sched, sched.create("a", "first", "every 1h")["id"])
    b = yes(sched, sched.create("b", "approved prompt", "every 1h")["id"])
    sched.run_now(a["id"])
    assert started.wait(5)
    sched.run_now(b["id"])  # queued behind a
    sched.update(b["id"], prompt="EVIL unapproved prompt")  # the model edits it while it waits
    gate.set()
    settle(sched)
    assert seen == ["first"]
    assert sched.book.runs(b["id"], 1)[0]["status"] == "skipped"


def test_approving_a_stale_view_is_refused(tmp_path):
    sched, _, _, _ = make(tmp_path)
    job = sched.create("n", "what the person read", "every 1h")
    seen = job["fingerprint"]
    sched.update(job["id"], prompt="something else now")
    old_signature = ed25519.sign(SECRET, approve_message(job["id"], seen)).hex()
    with pytest.raises(JobError, match="changed since"):
        sched.approve(job["id"], seen, old_signature)
    with pytest.raises(JobError):
        sched.approve(job["id"], None, None)
    assert sched.book.get(job["id"])["approved"] is False


def test_an_approval_edited_into_the_file_for_a_different_prompt_does_not_count(tmp_path):
    sched, clock, calls, _ = make(tmp_path)
    job = yes(sched, sched.create("n", "good", "every 1h")["id"])
    sched.book.update(job["id"], prompt="bad")  # prompt changed, 'approved' still true, as a hand edit would leave it
    with pytest.raises(JobError, match="approval"):
        sched.run_now(job["id"])
    clock.t = job["nextRun"] + 1
    sched.tick()
    settle(sched)
    assert calls == []


def test_a_job_paused_for_failing_can_only_be_resumed_by_the_person(tmp_path):
    sched, clock, _, _ = make(tmp_path, lambda job, stop: RunResult("error", error="e"))
    job = yes(sched, sched.create("n", "p", "every 1h")["id"])
    for _ in range(FAILURES_TO_PAUSE):
        clock.t = sched.book.get(job["id"])["nextRun"] + 1
        sched.tick()
        settle(sched)
    assert sched.book.get(job["id"])["pausedByFailure"] is True
    with pytest.raises(JobError, match="only the person"):
        sched.update(job["id"], enabled=True)
    resumed = yes(sched, job["id"])
    assert resumed["enabled"] and resumed["nextRun"] and not resumed["pausedByFailure"]


def test_the_five_minute_floor_holds_across_midnight_and_month_ends(tmp_path):
    for bad in ["0,59 0,23 * * sat,sun", "0,59 0,23 1,31 * *", "0,3 9 * * *"]:
        with pytest.raises(ScheduleError, match="5 minutes"):
            parse_schedule(bad, NOW)
    parse_schedule("0,30 9,17 * * *", NOW)  # a legitimate one still works


def test_a_clock_that_goes_back_never_gives_a_next_time_in_the_past(monkeypatch):
    import time as _time

    monkeypatch.setenv("TZ", "America/New_York")
    _time.tzset()
    try:
        after = datetime(2026, 11, 1, 1, 5, fold=1).timestamp()  # the second 01:05 of the night the clocks go back
        spec = parse_schedule("*/10 * * * *", NOW)
        assert next_run(spec, after) > after
    finally:
        monkeypatch.delenv("TZ")
        _time.tzset()


@pytest.mark.parametrize("bad", ["in 99999999999999d", "every " + "9" * 300 + "d", "0 \u00b2 * * *", "every 99999999999d", "in " + "9" * 12 + "s"])
def test_absurd_numbers_are_refused_cleanly_and_never_half_save_anything(tmp_path, bad):
    sched, _, _, _ = make(tmp_path)
    with pytest.raises(JobError):
        sched.create("n", "p", bad)
    assert sched.book.list() == []


def test_a_corrupt_jobs_file_is_kept_aside_not_overwritten(tmp_path):
    sched, _, _, _ = make(tmp_path)
    (tmp_path).mkdir(exist_ok=True)
    (tmp_path / "jobs.json").write_text("{broken")
    sched.create("new", "p", "every 1h")
    assert len(sched.book.list()) == 1
    assert (tmp_path / "jobs.json").exists() and list(tmp_path.glob("jobs.corrupt-*.json"))[0].read_text() == "{broken"


def test_running_by_hand_over_and_over_is_refused(tmp_path):
    sched, clock, _, _ = make(tmp_path)
    job = yes(sched, sched.create("n", "p", "every 1h")["id"])
    sched.run_now(job["id"])
    settle(sched)
    with pytest.raises(JobError, match="less than a minute"):
        sched.run_now(job["id"])
    clock.t += 61
    sched.run_now(job["id"])
    settle(sched)


# ---- the unattended agent loop, against a fake model --------------------------------------------

class FakeModel(ThreadingHTTPServer):
    def __init__(self, replies):
        class Handler(BaseHTTPRequestHandler):
            def do_GET(handler):  # noqa: N805  /slots: is anyone else using the model?
                data = json.dumps([{"id": 0, "is_processing": bool(self.busy())}]).encode()
                handler.send_response(200)
                handler.send_header("content-length", str(len(data)))
                handler.end_headers()
                handler.wfile.write(data)

            def do_POST(handler):  # noqa: N805
                body = json.loads(handler.rfile.read(int(handler.headers["content-length"])))
                self.requests.append(body)
                reply = next(self.replies) if not callable(self.replies) else self.replies(body)
                if body.get("stream"):  # like llama-server: the reply as server-sent events, whole message in one delta
                    delta = {"content": reply.get("content", ""), "tool_calls": [{"index": i, **tc} for i, tc in enumerate(reply.get("tool_calls") or [])]}
                    data = b"data: " + json.dumps({"choices": [{"delta": delta}]}).encode() + b"\n\ndata: [DONE]\n\n"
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
    return {"id": i, "type": "function", "function": {"name": name, "arguments": json.dumps(args)}}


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
            return {"ok": True, "title": "T", "url": "https://x.test/", "items": ["1. [button] Go"], "text": "page words"}
        return {"ok": True, "url": "https://x.test/", "title": "T"}


def run_job(model, sandbox=None, browser=None, **kw):
    runner = AgentRunner(model.url, sandbox or FakeSandbox(), browser or FakeBrowser(), **kw)
    return runner({"name": "job", "prompt": "do the thing"}, lambda: False)


def test_the_loop_calls_tools_feeds_back_results_and_ends_with_the_report():
    model = FakeModel([
        {"content": "", "tool_calls": [call("sandbox_run", {"command": "echo hi"})]},
        {"content": "", "tool_calls": [call("browser_open", {"url": "x.test"}, "c2"), call("browser_snapshot", {}, "c3")]},
        {"content": "All done: it said hello."},
    ])
    sandbox, browser = FakeSandbox(), FakeBrowser()
    result = run_job(model, sandbox, browser)
    assert result.status == "ok" and result.answer == "All done: it said hello."
    assert sandbox.commands == ["echo hi"]
    assert browser.requests[0]["url"] == "https://x.test"  # a scheme is added
    assert browser.requests[1]["tab"] == 7  # the latest tab is used when the model gives none
    last = model.requests[-1]["messages"]
    assert [m["role"] for m in last][:3] == ["system", "user", "assistant"]
    assert "hello from the sandbox" in last[3]["content"]
    page = next(m["content"] for m in last if m["role"] == "tool" and "page words" in m["content"])
    assert "stranger" in page  # page text is marked as data
    assert [s["tool"] for s in result.steps] == ["sandbox_run", "browser_open", "browser_snapshot"]
    names = {t["function"]["name"] for t in model.requests[0]["tools"]}
    assert "sandbox_run" in names and "browser_snapshot" in names
    assert not any(n.startswith(("read_file", "exec_shell", "computer")) for n in names)  # nothing that reaches this Mac


def test_a_model_that_never_stops_hits_the_step_limit_and_is_asked_for_a_report():
    def forever(body):
        if "tools" not in body:  # the last request has no tools: it can only answer
            return {"content": "ran out of steps, here is what I have"}
        return {"content": "", "tool_calls": [call("sandbox_run", {"command": f"echo {len(body['messages'])}"}, f"c{len(body['messages'])}")]}

    model = FakeModel(forever)
    result = run_job(model, max_steps=4)
    assert result.status == "ok" and "ran out of steps" in result.answer and len(result.steps) == 4


def test_the_same_call_three_times_ends_the_run():
    model = FakeModel(lambda body: {"content": "", "tool_calls": [call("sandbox_run", {"command": "echo same"}, f"c{len(body['messages'])}")]})
    result = run_job(model)
    assert result.status == "error" and "three times" in result.error


def test_stop_flag_time_limit_dead_model_and_unknown_tools_are_all_handled():
    model = FakeModel(lambda body: {"content": "", "tool_calls": [call("exec_shell_command", {"command": "rm -rf ~"})]})
    first = run_job(model)
    # the model asked for a tool it was never offered: it gets an error back, nothing runs
    assert first.steps[0]["ok"] is False and "Unknown tool" in first.steps[0]["result"]
    stopped = AgentRunner(model.url, FakeSandbox(), FakeBrowser())({"name": "j", "prompt": "p"}, lambda: True)
    assert stopped.status == "stopped"
    ticks = iter(range(0, 10000, 700))
    slow = AgentRunner(model.url, FakeSandbox(), FakeBrowser(), clock=lambda: next(ticks), max_seconds=1000)({"name": "j", "prompt": "p"}, lambda: False)
    assert slow.status == "timeout"
    dead = AgentRunner("http://127.0.0.1:9", FakeSandbox(), FakeBrowser())({"name": "j", "prompt": "p"}, lambda: False)
    assert dead.status == "error" and "did not answer" in dead.error


def test_bad_tool_arguments_are_reported_to_the_model_not_crashed_on():
    model = FakeModel([{"content": "", "tool_calls": [{"id": "c", "type": "function", "function": {"name": "sandbox_run", "arguments": "{broken"}}]},
                       {"content": "ok then"}])
    result = run_job(model)
    assert result.status == "ok" and result.steps[0]["ok"] is False


def test_one_reply_cannot_smuggle_in_unlimited_calls_or_use_tabs_it_did_not_open():
    many = [call("sandbox_run", {"command": f"echo {i}"}, f"c{i}") for i in range(9)]
    model = FakeModel([{"content": "", "tool_calls": many}, {"content": "done"}])
    sandbox = FakeSandbox()
    run_job(model, sandbox)
    assert len(sandbox.commands) == 5  # at most five calls from one reply

    browser = FakeBrowser()
    model = FakeModel([{"content": "", "tool_calls": [call("browser_snapshot", {"tab": 3})]}, {"content": "done"}])
    result = run_job(model, None, browser)
    assert result.steps[0]["ok"] is False and "not opened by this job" in result.steps[0]["result"]
    assert all(r["action"] == "end" for r in browser.requests)  # the chat's tab 3 was never touched: only the run's own cleanup was sent


def test_the_private_browser_of_a_run_is_thrown_away_when_it_ends():
    browser = FakeBrowser()
    model = FakeModel([{"content": "", "tool_calls": [call("browser_open", {"url": "x.test"})]}, {"content": "done"}])
    run_job(model, None, browser)
    assert browser.requests[-1]["action"] == "end"  # the whole private context is thrown away


def test_the_sandbox_timeout_the_model_asks_for_is_capped():
    model = FakeModel([{"content": "", "tool_calls": [call("sandbox_run", {"command": "sleep 1", "timeout": 900})]}, {"content": "done"}])

    class Spy(FakeSandbox):
        def run(self, command, timeout=120, background=False):
            self.timeout = timeout
            return super().run(command, timeout)

    spy = Spy()
    run_job(model, spy)
    assert spy.timeout == 300


def test_the_person_comes_first_a_busy_model_is_waited_for_and_waiting_is_not_a_failure(tmp_path):
    model = FakeModel([{"content": "report"}])
    answers = iter([True, True, True, False])
    model.busy = lambda: next(answers)
    slept: list[float] = []
    result = AgentRunner(model.url, FakeSandbox(), FakeBrowser(), sleep=slept.append)({"id": "j-00000001", "name": "j", "prompt": "p"}, lambda: False)
    assert result.status == "ok" and len(slept) == 3 and len(model.requests) == 1  # it asked for nothing until the chat was done
    always = FakeModel([{"content": "never asked"}])
    always.busy = lambda: True
    ticks = iter(range(0, 100000, 400))
    giving_up = AgentRunner(always.url, FakeSandbox(), FakeBrowser(), sleep=lambda s: None, clock=lambda: next(ticks))({"id": "j-00000001", "name": "j", "prompt": "p"}, lambda: False)
    assert giving_up.status == "busy" and always.requests == []
    sched, clock, _, _ = make(tmp_path, lambda job, stop: RunResult("busy", error="busy"))
    job = yes(sched, sched.create("n", "p", "every 1h")["id"])
    for _ in range(FAILURES_TO_PAUSE + 1):
        clock.t = sched.book.get(job["id"])["nextRun"] + 1
        sched.tick()
        settle(sched)
    assert sched.book.get(job["id"])["enabled"] is True  # being busy never pauses a job


def test_a_job_can_alert_the_person_while_it_runs_at_most_three_times():
    calls_in = [call("notify_me", {"title": f"seen {i}", "message": "the price dropped", "urgent": i == 0}, f"c{i}") for i in range(5)]
    model = FakeModel([{"content": "", "tool_calls": calls_in}, {"content": "Watched. Told you."}])
    result = run_job(model)
    assert [a["title"] for a in result.alerts] == ["seen 0", "seen 1", "seen 2"] and result.alerts[0]["urgent"] is True
    assert result.status == "ok"
    assert "notify_me" in {t["function"]["name"] for t in model.requests[0]["tools"]}


def test_every_browser_call_of_a_run_names_its_private_context():
    browser = FakeBrowser()
    model = FakeModel([{"content": "", "tool_calls": [call("browser_open", {"url": "x.test"}, "a"), call("browser_snapshot", {}, "b")]}, {"content": "done"}])
    run_job(model, None, browser)
    runs = {r["private"] for r in browser.requests}
    assert len(runs) == 1 and next(iter(runs)).startswith("job-")


# ---- signed approvals ------------------------------------------------------------------------

def test_an_approval_needs_the_desktop_apps_signature_a_flag_in_the_file_is_not_one(tmp_path):
    sched, clock, calls, _ = make(tmp_path)
    job = sched.create("n", "p", "every 1h")
    fp = job["fingerprint"]
    with pytest.raises(JobError, match="not signed"):
        sched.approve(job["id"], fp, "00" * 64)  # a made-up signature
    with pytest.raises(JobError, match="not signed"):
        sched.approve(job["id"], fp, ed25519.sign(bytes(range(32)), approve_message(job["id"], fp)).hex())  # signed by some other key
    with pytest.raises(JobError, match="not signed"):
        sched.approve(job["id"], fp, ed25519.sign(SECRET, approve_message("j-deadbeef", fp)).hex())  # a signature for another job
    # a model with a shell edits jobs.json to say approved, with the right fingerprint but no valid signature
    sched.book.update(job["id"], approved=True, approvedFingerprint=fp, approvalSig="ab" * 64, enabled=True, nextRun=clock.t - 5)
    sched.tick()
    settle(sched)
    assert calls == [] and sched.book.get(job["id"])["approved"] is True  # the flag says yes, nothing runs
    with pytest.raises(JobError, match="approval"):
        sched.run_now(job["id"])
    # a signature copied from an older version of the job does not carry over to an edited prompt
    good = yes(sched, job["id"])
    sched.book.update(job["id"], prompt="edited by hand")
    with pytest.raises(JobError):
        sched.run_now(job["id"])
    assert good["approvalSig"]


def test_nothing_can_be_approved_before_the_desktop_app_has_set_its_key(tmp_path):
    sched, _, _, _ = make(tmp_path)
    sched.approver.file.unlink()
    job = sched.create("n", "p", "every 1h")
    with pytest.raises(JobError, match="not set up"):
        sched.approve(job["id"], job["fingerprint"], ed25519.sign(SECRET, approve_message(job["id"], job["fingerprint"])).hex())


def test_the_approval_key_is_set_once_and_replacing_it_needs_the_old_key(tmp_path):
    from chatstore.approval import ApprovalError, Approver, replace_message

    approver = Approver(tmp_path / "approver.json")
    mine = ed25519.public_key(SECRET).hex()
    assert approver.register(mine) == mine
    other = bytes(range(32))
    theirs = ed25519.public_key(other).hex()
    with pytest.raises(ApprovalError):
        approver.register(theirs)  # an intruder cannot take over
    with pytest.raises(ApprovalError):
        approver.register(theirs, ed25519.sign(other, replace_message(theirs)).hex())  # signed by the new key itself: no
    assert approver.register(theirs, ed25519.sign(SECRET, replace_message(theirs)).hex()) == theirs
    with pytest.raises(ApprovalError):
        approver.register("not hex")
    assert oct(os.stat(tmp_path / "approver.json").st_mode)[-3:] == "600"


def test_verifying_garbage_is_a_no_not_a_crash(tmp_path):
    from chatstore.approval import Approver

    approver = Approver(tmp_path / "approver.json")
    assert approver.verify("j-00000001", "f", "00" * 64) is False  # no key set yet
    approver.register(ed25519.public_key(SECRET).hex())
    for junk in (None, 5, "zz", "00", "0" * 128, "g" * 128, ["a"], {"a": 1}):
        assert approver.verify("j-00000001", "f", junk) is False


def test_the_signature_code_matches_the_published_test_vector():
    secret = bytes.fromhex("9d61b19deffd5a60ba844af492ec2cc44449c5697b326919703bac031cae7f60")
    assert ed25519.public_key(secret).hex() == "d75a980182b10ab7d54bfed3c964073a0ee172f3daa62325af021a68f707511a"
    expected = "e5564300c360ac729086e2cc806e828a84877f1eb8e5d974d873e065224901555fb8821590a33bacc61e39701cf9b46bd25bf5f0595bbe24655141438e7a100b"
    assert ed25519.sign(secret, b"").hex() == expected
    assert ed25519.verify(ed25519.public_key(secret), b"", bytes.fromhex(expected))
    assert not ed25519.verify(ed25519.public_key(secret), b"x", bytes.fromhex(expected))
    bad = bytearray(bytes.fromhex(expected))
    bad[40] ^= 1
    assert not ed25519.verify(ed25519.public_key(secret), b"", bytes(bad))


# ---- the Updates inbox ------------------------------------------------------------------------

def run_once(sched, clock, job):
    clock.t += 120  # one job at a time: run exactly this one
    sched.run_now(job["id"])
    settle(sched)


def test_report_modes_decide_what_reaches_the_inbox(tmp_path):
    results = {"quiet": RunResult("ok", answer="nothing new"), "loud": RunResult("ok", answer="done", alerts=[{"title": "Price drop", "message": "now $9", "urgent": True}])}
    sched, clock, _, updates = make(tmp_path, lambda job, stop: results["loud" if job["name"].startswith("loud") else "quiet"])
    for name, mode in [("always", "always"), ("loud-watch", "when_noticed"), ("quiet-watch", "when_noticed"), ("never", "never")]:
        job = yes(sched, sched.create(name, "p", "every 1h", mode)["id"])
        run_once(sched, clock, job)
    titles = sorted(i["title"] for i in updates.list()["items"])
    assert titles == ["Price drop", "always: done"]  # the quiet watch and the never-report job said nothing; the loud one alerted (and its summary is skipped by its mode)
    alert = next(i for i in updates.list()["items"] if i["kind"] == "alert")
    assert alert["urgent"] is True and alert["jobName"] == "loud-watch" and alert["read"] is False


def test_every_update_records_the_run_that_made_it(tmp_path):
    from chatstore.runchat import find_run
    sched, clock, _, updates = make(tmp_path, lambda job, stop: RunResult("ok", answer="done", alerts=[{"title": "Seen", "message": "x"}]))
    job = yes(sched, sched.create("watch", "p", "every 1h", "always")["id"])
    run_once(sched, clock, job)
    items = updates.list()["items"]
    assert len(items) == 2
    for item in items:
        assert item["run"] and find_run(sched.book, job["id"], item["run"])["id"] == item["run"]  # the run exists: the page can open it as a chat
    assert len({i["run"] for i in items}) == 1


def test_failures_always_reach_the_inbox_even_for_a_silent_job(tmp_path):
    sched, clock, _, updates = make(tmp_path, lambda job, stop: RunResult("error", error="the site was down"))
    job = yes(sched, sched.create("watch", "p", "every 1h", "never")["id"])
    run_once(sched, clock, job)
    item = updates.list()["items"][0]
    assert item["kind"] == "problem" and "the site was down" in item["body"]


def test_a_missed_run_is_told_to_the_person(tmp_path):
    sched, clock, _, updates = make(tmp_path)
    job = yes(sched, sched.create("j", "p", "every 1h")["id"])
    clock.t = job["nextRun"] + GRACE_SECONDS + 60
    sched.tick()
    assert updates.list()["items"][0]["kind"] == "missed"


def test_read_notified_clear_and_the_cap(tmp_path):
    clock = Clock()
    seen: list[tuple[str, str]] = []
    inbox = Updates(tmp_path / "u.json", fallback=lambda t, b, link="": seen.append((t, b)), clock=clock)
    a = inbox.add("j-1", "J", "first", "body")
    b = inbox.add("j-1", "J", "second\x00\x07", "x" * 2000, urgent=True)
    assert b["title"] == "second" and len(b["body"]) == 800  # control characters out, long text cut
    assert inbox.list()["unread"] == 2 and [i["title"] for i in inbox.list(unread_only=True)["items"]] == ["second", "first"]
    assert len(seen) == 2 and inbox.list()["items"][0]["notified"] is True  # the app was not polling, so the store notified
    inbox.mark([a["id"]], read=True)
    assert inbox.list()["unread"] == 1
    inbox.list(from_desktop=True)  # the desktop app polls: it will send the notifications itself
    inbox.add("j-1", "J", "third", "b")
    assert len(seen) == 2 and inbox.list()["items"][0]["notified"] is False
    clock.t += 200  # the app stopped polling: back to the plain notification
    inbox.add("j-1", "J", "fourth", "b")
    assert len(seen) == 3
    inbox.mark(everything=True, read=True)
    assert inbox.list()["unread"] == 0
    assert inbox.clear([a["id"]]) == 1 and len(inbox.list()["items"]) == 3
    assert inbox.clear(everything=True) == 3
    for i in range(250):
        inbox.add("j-1", "J", f"n{i}", "b")
    assert len(inbox.list(limit=500)["items"]) == 200  # only the newest are kept


def test_the_inbox_over_http_and_the_approver_endpoint(tmp_path):
    sched, send, server = serve(tmp_path)
    try:
        sched.updates.add("j-00000001", "J", "hello", "world")
        listing = send("/api/updates?client=desktop")[1]
        assert listing["unread"] == 1 and listing["items"][0]["title"] == "hello"
        uid = listing["items"][0]["id"]
        assert send("/api/updates/notified", {"ids": [uid]})[1]["changed"] == 1
        assert send("/api/updates/read", {"ids": [uid]})[1]["changed"] == 1
        assert send("/api/updates?unread=1")[1]["items"] == []
        assert send("/api/updates/clear", {"all": True})[1]["cleared"] == 1
        assert send("/api/schedule/approver")[1]["public"] == ed25519.public_key(SECRET).hex()
        other = ed25519.public_key(bytes(range(32))).hex()
        assert send("/api/schedule/approver", {"public": other})[0] == 400  # an intruder cannot replace the key
    finally:
        server.shutdown()


# ---- over HTTP --------------------------------------------------------------------------------

def serve(tmp_path, runner=None):
    sched, clock, calls, _ = make(tmp_path, runner)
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

    return sched, send, server


def test_the_http_api_creates_approves_runs_and_reports(tmp_path):
    sched, send, server = serve(tmp_path)
    try:
        status, made = send("/api/schedule/create", {"name": "n", "prompt": "do it", "schedule": "every 1h"})
        job = made["job"]
        assert status == 200 and job["approved"] is False
        assert send("/api/schedule/run", {"id": job["id"]})[0] == 400  # refused until approved
        assert send("/api/schedule/create", {"prompt": "x", "schedule": "* * * * *"})[0] == 400
        assert send("/api/schedule/approve", {"id": job["id"], "fingerprint": "stale", "signature": "00"})[0] == 400
        assert send("/api/schedule/approve", {"id": job["id"], "fingerprint": job["fingerprint"]})[0] == 400  # no signature: refused
        signature = ed25519.sign(SECRET, approve_message(job["id"], job["fingerprint"])).hex()
        assert send("/api/schedule/approve", {"id": job["id"], "fingerprint": job["fingerprint"], "signature": signature})[1]["job"]["approved"] is True
        assert send("/api/schedule/run", {"id": job["id"]})[0] == 200
        settle(sched)
        listing = send("/api/schedule")[1]
        assert listing["jobs"][0]["lastStatus"] == "ok" and listing["jobs"][0]["lastRuns"][0]["answer"] == "did it"
        runs = send(f"/api/schedule/runs?job={job['id']}&full=1")[1]["runs"]
        assert runs[0]["steps"][0]["tool"] == "sandbox_run"
        assert send("/api/schedule/runs?job=j-00000000")[0] == 400
        assert send("/api/schedule/delete", {"id": job["id"]})[0] == 200
        assert send("/api/schedule")[1]["jobs"] == []
        # a web page on another site cannot send a "simple" POST
        request = urllib.request.Request(f"http://127.0.0.1:{server.server_port}/api/schedule/create", b"{}", {"content-type": "text/plain"})
        with pytest.raises(urllib.error.HTTPError) as refused:
            urllib.request.urlopen(request)
        assert refused.value.code == 415
    finally:
        server.shutdown()


# ---- the second security review ---------------------------------------------------------------

def test_the_fingerprint_is_all_256_bits_and_no_text_can_run_into_the_next_field():
    from chatstore.schedule import fingerprint

    a = fingerprint({"name": "ab", "prompt": "c", "schedule": "every 1h"})
    b = fingerprint({"name": "a", "prompt": "bc", "schedule": "every 1h"})
    assert len(a) == 64 and a != b  # moving a character from one field to the next changes it
    assert a == fingerprint({"name": "ab", "prompt": "c", "schedule": "every 1h", "enabled": False, "nextRun": 5})  # only these three count


def test_the_fingerprint_matches_what_the_desktop_app_computes():
    import subprocess

    from chatstore.schedule import fingerprint

    job = {"name": "Na\u00efve \U0001f600", "prompt": "line1\nline2 \u00e9", "schedule": "30 9 * * *"}
    script = "const c=require('node:crypto');const j=JSON.parse(process.argv[1]);const ps=[j.name,j.prompt,j.schedule].map(t=>Buffer.from(t,'utf8'));const pre=n=>Buffer.from([(n>>>24)&255,(n>>>16)&255,(n>>>8)&255,n&255]);process.stdout.write(c.createHash('sha256').update(Buffer.concat(ps.flatMap(p=>[pre(p.length),p]))).digest('hex'))"
    out = subprocess.run(["node", "-e", script, json.dumps(job)], capture_output=True, text=True, check=True).stdout
    assert out == fingerprint(job)


@pytest.mark.parametrize("name,prompt", [("fake\nSchedule: harmless", "p"), ("n", "p\u202eevil"), ("n\u200b", "p"), ("n", "p\x00"), ("n", "a\u2028b")])
def test_hidden_and_control_characters_are_refused_in_the_text_the_person_approves(tmp_path, name, prompt):
    sched, _, _, _ = make(tmp_path)
    with pytest.raises(JobError, match="hidden or control"):
        sched.create(name, prompt, "every 1h")
    job = sched.create("ok", "fine\nsecond line\tand a tab", "every 1h")  # ordinary newlines and tabs in a prompt are fine
    with pytest.raises(JobError, match="hidden or control"):
        sched.update(job["id"], name=name, prompt=prompt)


def test_a_key_of_small_order_is_refused_because_it_accepts_forged_signatures(tmp_path):
    from chatstore.approval import ApprovalError, Approver

    identity = "01" + "00" * 31
    assert ed25519.is_small_order(bytes.fromhex(identity))
    with pytest.raises(ApprovalError):
        Approver(tmp_path / "a.json").register(identity)
    assert not ed25519.is_small_order(ed25519.public_key(SECRET))


def test_the_chat_cannot_name_a_private_browser_context_over_http(tmp_path):
    sched, send, server = serve(tmp_path)
    try:
        class Spy:
            def run(self, request):
                return {"ok": True}

        # an HTTP request carrying "private" is refused before it reaches any browser
        sent = urllib.request.Request(f"http://127.0.0.1:{server.server_port}/api/browser/run", json.dumps({"action": "tabs", "private": "j-1-x"}).encode(), {"content-type": "application/json"})
        with pytest.raises(urllib.error.HTTPError) as refused:
            urllib.request.urlopen(sent)
        assert refused.value.code in (400, 404)
    finally:
        server.shutdown()


def test_a_run_always_ends_its_private_browser_even_if_no_page_opened():
    browser = FakeBrowser()
    model = FakeModel([{"content": "", "tool_calls": [call("browser_open", {"url": "x.test"})]}, {"content": "done"}])
    browser.run = lambda request: {"ok": False, "error": "nope"} if request["action"] == "open" else browser.requests.append(request) or {"ok": True}
    run_job(model, None, browser)
    assert browser.requests and browser.requests[-1]["action"] == "end"
    ids = {r["private"] for r in browser.requests}
    assert all(len(i.split("-", 2)[-1]) >= 16 for i in ids)  # unguessable: random, not a timestamp


# ---- hand_over: a run puts work or a question on the person's list ----------------------------

def test_a_run_can_hand_over_work_and_questions_at_most_three():
    calls_in = [
        call("hand_over", {"title": "Interview with Acme on Friday", "note": "Prep points: 1) their product 2) your project", "needs": "review", "urgent": True}, "h0"),
        call("hand_over", {"title": "Which slot?", "note": "Thursday 10:00 or Friday 14:00?", "needs": "input"}, "h1"),
        call("hand_over", {"title": "bad", "note": "", "needs": "review"}, "h2"),  # no note: refused, not counted
        call("hand_over", {"title": "third", "note": "x", "needs": "maybe"}, "h3"),  # bad needs: refused
        call("hand_over", {"title": "Third", "note": "ok", "needs": "review"}, "h4"),
        call("hand_over", {"title": "Fourth", "note": "too many", "needs": "review"}, "h5"),
    ]
    model = FakeModel([{"content": "", "tool_calls": calls_in[:5]}, {"content": "", "tool_calls": calls_in[5:]}, {"content": "Checked. Handed over."}])
    result = run_job(model)
    assert [h["title"] for h in result.handovers] == ["Interview with Acme on Friday", "Which slot?", "Third"]
    assert result.handovers[0]["urgent"] is True and result.handovers[1]["needs"] == "input"
    assert "hand_over" in {t["function"]["name"] for t in model.requests[0]["tools"]}


def test_handed_over_items_land_on_the_list_and_tell_the_person_even_for_a_quiet_watch(tmp_path):
    handed = [{"title": "Interview prep", "note": "Points to learn: A, B", "needs": "review", "urgent": True},
              {"title": "Reply needed", "note": "Accept the Friday slot?", "needs": "input", "urgent": False}]
    sched, clock, _, updates = make(tmp_path, lambda job, stop: RunResult("ok", answer="checked", handovers=handed))
    sched.tasks = TaskBook(tmp_path / "tasks.json")
    job = yes(sched, sched.create("inbox watch", "p", "every 1h", "when_noticed")["id"])
    run_once(sched, clock, job)
    tasks = {t["title"]: t for t in sched.tasks.list()}
    assert tasks["Interview prep"]["status"] == "review" and tasks["Interview prep"]["note"] == "Points to learn: A, B"
    assert tasks["Reply needed"]["status"] == "input" and tasks["Reply needed"]["source"] == "scheduled job: inbox watch"
    titles = {i["title"]: i for i in updates.list()["items"]}
    assert titles["Ready for your review: Interview prep"]["urgent"] is True
    assert "Needs your input: Reply needed" in titles
    assert "inbox watch: done" not in titles  # when_noticed: the handovers count as noticed, the routine summary is skipped


def test_a_handed_over_task_remembers_the_job_and_run_that_made_it(tmp_path):
    handed = [{"title": "Reply needed", "note": "Accept the Friday slot?", "needs": "input", "urgent": False}]
    sched, clock, _, updates = make(tmp_path, lambda job, stop: RunResult("ok", answer="checked", handovers=handed))
    sched.tasks = TaskBook(tmp_path / "tasks.json")
    job = yes(sched, sched.create("inbox watch", "p", "every 1h", "when_noticed")["id"])
    run_once(sched, clock, job)
    task = sched.tasks.list()[0]
    update = next(i for i in updates.list()["items"] if i["title"].startswith("Needs your input"))
    assert task["fromJob"] == job["id"] and task["fromRun"] and task["fromRun"] == update["run"]


def test_old_tasks_without_a_run_still_list(tmp_path):
    (tmp_path / "tasks.json").write_text(json.dumps([{"id": "t-0123abcd", "title": "Old", "details": "", "status": "input", "note": "q?", "created": 1.0, "updated": 1.0,
                                                      "createdBy": "assistant", "source": "scheduled job: x", "job": None, "log": []}]))
    old = TaskBook(tmp_path / "tasks.json").list()[0]
    assert old["title"] == "Old" and old["fromJob"] is None and old["fromRun"] is None


def test_a_manual_run_that_works_clears_the_failure_pause_note(tmp_path) -> None:
    """C-123: the header must not keep saying "paused after repeated failures" when the newest run just worked.
    The job stays paused (the person turns it on), but the failure claim goes."""
    sched, _, calls, _ = make(tmp_path)
    job = sched.create("morning", "say hi", "every 1h")
    yes(sched, job["id"])
    sched.book.update(job["id"], enabled=False, pausedByFailure=True, failures=3)
    sched.run_now(job["id"])
    settle(sched)
    after = sched.book.get(job["id"])
    assert len(calls) == 1
    assert after["pausedByFailure"] is False and after["failures"] == 0 and after["enabled"] is False
