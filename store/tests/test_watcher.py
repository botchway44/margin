"""The background watcher: the launchd plist, the one-store lock, the start events, interrupted runs, and the routes (fake launchctl)."""

import json
import os
import plistlib
import subprocess
import sys
import threading
import time
import urllib.error
import urllib.request
from pathlib import Path

import pytest

from chatstore import ed25519
from chatstore.db import Store
from chatstore.instance import AlreadyRunning, Instance, acquire_lock, read_events
from chatstore.launchagent import DEFAULT_LABEL, Launchd, WatcherError, plist_xml
from chatstore.schedule import JobBook, RunResult, Scheduler
from chatstore.server import make_server
from chatstore.updates import Updates

from test_schedule import NOW, Clock, settle, yes


# ---- the plist ----------------------------------------------------------------------------------

def test_plist_runs_the_store_at_login_and_keeps_it_alive(tmp_path: Path) -> None:
    data = plistlib.loads(plist_xml("app.margin.store", tmp_path / "run.sh", tmp_path / "logs", {"MARGIN_DATA_DIR": "/x"}))
    assert data["Label"] == "app.margin.store"
    assert data["ProgramArguments"] == ["/bin/bash", str(tmp_path / "run.sh")]
    assert data["RunAtLoad"] is True and data["KeepAlive"] is True
    assert data["ThrottleInterval"] == 10
    assert data["EnvironmentVariables"]["ONLY"] == "store" and data["EnvironmentVariables"]["MARGIN_DATA_DIR"] == "/x"
    assert data["StandardOutPath"].startswith(str(tmp_path / "logs")) and data["StandardErrorPath"].startswith(str(tmp_path / "logs"))


def test_default_label_and_test_overrides(monkeypatch: pytest.MonkeyPatch, tmp_path: Path) -> None:
    from chatstore import launchagent

    monkeypatch.delenv("MARGIN_WATCHER_LABEL", raising=False)
    monkeypatch.delenv("MARGIN_WATCHER_DIR", raising=False)
    assert launchagent.label() == DEFAULT_LABEL == "app.margin.store"
    assert launchagent.plist_dir() == Path.home() / "Library" / "LaunchAgents"
    monkeypatch.setenv("MARGIN_WATCHER_LABEL", "app.margin.store.test1")
    monkeypatch.setenv("MARGIN_WATCHER_DIR", str(tmp_path))
    assert launchagent.label() == "app.margin.store.test1" and launchagent.plist_dir() == tmp_path


class FakeLaunchctl:
    """Records every call and keeps the one thing a real launchctl keeps: which labels are loaded."""

    def __init__(self) -> None:
        self.calls: list[list[str]] = []
        self.loaded: set[str] = set()
        self.fail_bootstrap = False

    def __call__(self, args: list[str]) -> tuple[int, str]:
        self.calls.append(args)
        if args[0] == "bootstrap":
            if self.fail_bootstrap:
                return 5, "Bootstrap failed: 5: Input/output error"
            self.loaded.add(Path(args[2]).stem)
            return 0, ""
        if args[0] == "bootout":
            name = args[1].rsplit("/", 1)[1]
            if name not in self.loaded:
                return 113, "Could not find service"
            self.loaded.discard(name)
            return 0, ""
        if args[0] == "print":
            name = args[1].rsplit("/", 1)[1]
            return (0, f"{name} = {{\n\tstate = running\n\tpid = 4242\n}}") if name in self.loaded else (113, "Could not find service")
        return 1, "unknown"


def launchd(tmp_path: Path, fake: FakeLaunchctl, label: str = "app.margin.store.test1") -> Launchd:
    return Launchd(run=fake, uid=501, label=label, directory=tmp_path / "agents", run_script=tmp_path / "run.sh", log_dir=tmp_path / "logs", settle=0)


def test_install_uses_bootstrap_and_remove_uses_bootout_never_load_or_unload(tmp_path: Path) -> None:
    fake = FakeLaunchctl()
    agent = launchd(tmp_path, fake)
    assert agent.status().installed is False
    agent.install(settle=0)
    plist = tmp_path / "agents" / "app.margin.store.test1.plist"
    assert plist.is_file() and plistlib.loads(plist.read_bytes())["Label"] == "app.margin.store.test1"
    assert ["bootstrap", "gui/501", str(plist)] in fake.calls
    status = agent.status()
    assert status.installed and status.running
    agent.remove()()
    assert not plist.exists() and not agent.status().installed
    assert ["bootout", "gui/501/app.margin.store.test1"] in fake.calls
    assert not any(c[0] in ("load", "unload") for c in fake.calls)


def test_install_twice_does_not_stack_and_remove_without_install_is_fine(tmp_path: Path) -> None:
    fake = FakeLaunchctl()
    agent = launchd(tmp_path, fake)
    agent.remove()()  # nothing installed: no error
    agent.install(settle=0)
    agent.install(settle=0)
    assert fake.loaded == {"app.margin.store.test1"}


def test_a_failed_bootstrap_says_why_and_leaves_no_plist(tmp_path: Path) -> None:
    fake = FakeLaunchctl()
    fake.fail_bootstrap = True
    agent = launchd(tmp_path, fake)
    with pytest.raises(WatcherError, match="could not turn on"):
        agent.install(settle=0)
    assert not (tmp_path / "agents" / "app.margin.store.test1.plist").exists()


def test_a_folder_macos_will_not_let_launchd_read_is_said_plainly_and_nothing_stays_installed(tmp_path: Path) -> None:
    fake = FakeLaunchctl()
    agent = launchd(tmp_path, fake)

    def blocked(args: list[str]) -> tuple[int, str]:
        code, text = fake(args)
        if args[0] == "bootstrap":  # what launchd's bash prints when macOS says no
            (tmp_path / "logs").mkdir(exist_ok=True)
            with open(tmp_path / "logs" / "watcher-launchd.log", "a") as f:
                f.write("/bin/bash: /Users/x/Documents/margin/run.sh: Operation not permitted\n")
        return code, text

    agent.run = blocked
    with pytest.raises(WatcherError, match="Move Margin out of Documents"):
        agent.install(settle=2)
    assert not agent.plist.exists() and fake.loaded == set()


# ---- one store at a time ------------------------------------------------------------------------

def test_a_second_lock_is_refused_with_a_clear_message(tmp_path: Path) -> None:
    first = acquire_lock(tmp_path)
    with pytest.raises(AlreadyRunning, match="already running"):
        acquire_lock(tmp_path)
    first.release()
    acquire_lock(tmp_path).release()  # free again once the first store is gone


def test_a_lock_file_left_by_a_dead_store_does_not_block_a_new_one(tmp_path: Path) -> None:
    # C-187 (2026-12-09): store.lock still named a dead pid. The flock died with that process, so the file alone must never block.
    (tmp_path / "store.lock").write_text("99999999")
    lock = acquire_lock(tmp_path)
    assert (tmp_path / "store.lock").read_text() == str(os.getpid())
    lock.release()


def test_two_concurrent_store_starts_exactly_one_wins(tmp_path: Path) -> None:
    code = (
        "import sys, time\n"
        "from pathlib import Path\n"
        "from chatstore.instance import acquire_lock, AlreadyRunning\n"
        "try:\n"
        f"    lock = acquire_lock(Path({str(tmp_path)!r}))\n"
        "except AlreadyRunning:\n"
        "    print('LOST'); sys.exit(0)\n"
        "print('WON', flush=True); time.sleep(3)\n"
    )
    procs = [subprocess.Popen([sys.executable, "-c", code], stdout=subprocess.PIPE, text=True) for _ in range(2)]
    out = [p.communicate(timeout=20)[0].strip() for p in procs]
    assert sorted(out) == ["LOST", "WON"]


def test_the_lock_is_not_inherited_by_a_child_that_outlives_the_store(tmp_path: Path) -> None:
    lock = acquire_lock(tmp_path)
    child = subprocess.Popen(["sleep", "5"])
    try:
        lock.release()
        acquire_lock(tmp_path).release()  # the sleeping child does not hold it
    finally:
        child.kill()
        child.wait()


# ---- start events -------------------------------------------------------------------------------

def start(folder: Path, t: float, pid: int = 100, boot: float | None = None) -> dict:
    return Instance(folder, build="b1", clock=lambda: t, pid=pid, boot_time=boot).record_start()


def test_first_start_then_clean_restart_then_crash(tmp_path: Path) -> None:
    one = start(tmp_path, 1000.0, pid=1)
    assert one["reason"] == "first" and one["previousExit"] is None and one["pid"] == 1 and one["build"] == "b1"
    inst = Instance(tmp_path, build="b1", clock=lambda: 1100.0, pid=1)
    inst.mark_clean_exit()
    two = start(tmp_path, 1200.0, pid=2)
    assert two["reason"] == "clean-restart" and two["previousExit"] == "clean"
    three = start(tmp_path, 1300.0, pid=3)  # no clean marker: the store before it was killed
    assert three["reason"] == "restarted-after-crash" and three["previousExit"] == "crash"
    assert [e["pid"] for e in read_events(tmp_path)] == [1, 2, 3]
    lines = (tmp_path / "watcher" / "events.jsonl").read_text().splitlines()
    assert len(lines) == 3 and all(set(json.loads(x)) >= {"t", "pid", "build", "reason", "previousExit"} for x in lines)


def test_a_start_after_the_computer_started_again_is_a_login(tmp_path: Path) -> None:
    start(tmp_path, 1000.0, pid=1)
    login = start(tmp_path, 5000.0, pid=2, boot=4800.0)  # the Mac booted after the last store started
    assert login["reason"] == "login"
    later = start(tmp_path, 5100.0, pid=3, boot=4800.0)  # the last store started after the boot: a plain crash
    assert later["reason"] == "restarted-after-crash"


def test_summary_counts_restarts_in_the_last_day_and_keeps_20_events(tmp_path: Path) -> None:
    day = 86400.0
    start(tmp_path, 1000.0, pid=1)
    start(tmp_path, 1000.0 + 2 * day, pid=2)  # crash, but 2 days before "now"
    for i in range(30):
        start(tmp_path, 1000.0 + 3 * day + i, pid=10 + i)
    now = 1000.0 + 3 * day + 100
    summary = Instance(tmp_path, build="b1", clock=lambda: now).summary()
    assert summary["restartCount"] == 30
    assert len(summary["events"]) == 20 and summary["events"][0]["pid"] == 39  # newest first
    assert summary["lastStart"]["pid"] == 39


def test_a_torn_last_line_does_not_break_reading(tmp_path: Path) -> None:
    start(tmp_path, 1000.0, pid=1)
    with open(tmp_path / "watcher" / "events.jsonl", "a") as f:
        f.write('{"t": 1, "pid"')
    assert [e["pid"] for e in read_events(tmp_path)] == [1]


# ---- interrupted runs, then missed runs ----------------------------------------------------------

def make(tmp_path: Path, runner=None):
    clock = Clock()
    ran: list[dict] = []

    def default(job, should_stop):
        ran.append(job)
        return RunResult("ok", answer="did it")

    sched = Scheduler(JobBook(tmp_path), runner or default, Updates(tmp_path / "updates.json", clock=clock), clock=clock)
    from test_schedule import SECRET

    sched.approver.register(ed25519.public_key(SECRET).hex())
    return sched, clock, ran


def test_a_run_that_was_in_flight_when_the_store_died_is_marked_interrupted(tmp_path: Path) -> None:
    sched, clock, ran = make(tmp_path)
    job = yes(sched, sched.create("morning", "say hi", "every 1h")["id"])
    started = clock.t
    sched.book.add_run(job["id"], {"job": job["id"], "started": started, "status": "running", "trigger": "schedule", "answer": "", "error": "", "steps": []})
    clock.t += 30
    store_started_at = clock.t
    assert sched.recover(store_started_at) == 1
    record = sched.book.runs(job["id"])[0]
    assert record["status"] == "interrupted" and record["finished"] == clock.t
    assert "stopped" in record["error"] and record["error"].endswith(".")
    updates = sched.updates.list(False, 20, False)["items"]
    assert any(u["kind"] == "interrupted" and "morning" in u["title"] for u in updates)
    after = sched.book.get(job["id"])
    assert after["lastStatus"] == "interrupted" and after["enabled"] is True and after["nextRun"] > clock.t
    assert sched.recover(store_started_at) == 0  # told once, never twice
    assert ran == []


def test_a_run_that_finished_or_started_after_this_start_is_left_alone(tmp_path: Path) -> None:
    sched, clock, _ = make(tmp_path)
    job = yes(sched, sched.create("a", "p", "every 1h")["id"])
    sched.book.add_run(job["id"], {"job": job["id"], "started": clock.t - 100, "finished": clock.t - 90, "status": "ok", "trigger": "schedule", "answer": "x", "error": "", "steps": []})
    sched.book.add_run(job["id"], {"job": job["id"], "started": clock.t + 5, "status": "running", "trigger": "schedule", "answer": "", "error": "", "steps": []})
    assert sched.recover(clock.t) == 0
    assert {r["status"] for r in sched.book.runs(job["id"])} == {"ok", "running"}


def test_interrupted_is_marked_first_and_then_the_missed_run_is_caught_up(tmp_path: Path) -> None:
    sched, clock, ran = make(tmp_path)
    mid = yes(sched, sched.create("was running", "p1", "every 1h")["id"])
    due = yes(sched, sched.create("was due", "p2", "every 1h")["id"])
    sched.book.update(mid["id"], nextRun=clock.t + 7200)  # a tick moves the next time forward BEFORE it starts a run
    sched.book.add_run(mid["id"], {"job": mid["id"], "started": clock.t + 3590, "status": "running", "trigger": "schedule", "answer": "", "error": "", "steps": []})
    clock.t += 3600 + 600  # the store was off: "was due" is 10 minutes late (inside the grace), "was running" died at +3590
    sched.recover(clock.t)
    sched.tick()
    settle(sched)
    assert sched.book.runs(mid["id"], full=True)[0]["status"] == "interrupted"
    assert [j["name"] for j in ran] == ["was due"]  # caught up once; the interrupted job did not also run
    statuses = {r["status"] for r in sched.book.runs(due["id"])}
    assert statuses == {"ok"}


def test_a_run_writes_a_running_record_before_it_ends(tmp_path: Path) -> None:
    seen: list[str] = []
    holder: dict = {}

    def runner(job, should_stop):
        seen.extend(r["status"] for r in holder["sched"].book.runs(job["id"]))
        return RunResult("ok", answer="done")

    sched, clock, _ = make(tmp_path, runner)
    holder["sched"] = sched
    job = yes(sched, sched.create("a", "p", "every 1h")["id"])
    clock.t += 3600
    sched.tick()
    settle(sched)
    assert seen == ["running"]
    assert [r["status"] for r in sched.book.runs(job["id"])] == ["ok"]  # the same record, finished (no second file)


# ---- the routes (fake launchctl) -----------------------------------------------------------------

def serve(tmp_path: Path, fake: FakeLaunchctl):
    agent = launchd(tmp_path, fake)
    inst = Instance(tmp_path, build="b1")
    inst.record_start()
    server = make_server(Store(str(tmp_path / "c.db")), 0, allowed_origins={UI}, watcher=agent, instance=inst)
    threading.Thread(target=server.serve_forever, daemon=True).start()
    return server, f"http://127.0.0.1:{server.server_port}"


UI = "http://ui.test"
PAGE = {"Origin": UI, "Sec-Fetch-Site": "same-origin"}


def call(url: str, body: object | None = None, token: bool = True):
    data = None if body is None else json.dumps(body).encode()
    headers = {"Content-Type": "application/json"}
    if body is not None and token:
        base = url.split("/api/")[0]
        headers["x-margin-ui"] = json.load(urllib.request.urlopen(urllib.request.Request(base + "/api/ui-token", headers=PAGE)))["token"]
    request = urllib.request.Request(url, data=data, method="POST" if body is not None else "GET", headers=headers)
    try:
        with urllib.request.urlopen(request) as r:
            return r.status, json.load(r)
    except urllib.error.HTTPError as e:
        return e.code, json.load(e)


def test_routes_install_report_and_remove(tmp_path: Path) -> None:
    fake = FakeLaunchctl()
    server, base = serve(tmp_path, fake)
    try:
        status, body = call(f"{base}/api/watcher")
        assert status == 200 and body["installed"] is False and body["running"] is False
        assert body["lastStart"]["reason"] == "first" and body["restartCount"] == 0 and len(body["events"]) == 1
        assert call(f"{base}/api/watcher/install", {})[0] == 200
        _, body = call(f"{base}/api/watcher")
        assert body["installed"] is True and body["running"] is True
        assert call(f"{base}/api/watcher/remove", {})[0] == 200
        _, body = call(f"{base}/api/watcher")
        assert body["installed"] is False and body["running"] is False
    finally:
        server.shutdown()


def test_install_and_remove_need_the_app_pages_token(tmp_path: Path) -> None:
    fake = FakeLaunchctl()
    server, base = serve(tmp_path, fake)
    try:
        assert call(f"{base}/api/watcher/install", {}, token=False)[0] == 403
        assert call(f"{base}/api/watcher/remove", {}, token=False)[0] == 403
        assert not [c for c in fake.calls if c[0] == "bootstrap"]
    finally:
        server.shutdown()


def test_a_failed_install_is_a_plain_message_not_a_stack(tmp_path: Path) -> None:
    fake = FakeLaunchctl()
    fake.fail_bootstrap = True
    server, base = serve(tmp_path, fake)
    try:
        status, body = call(f"{base}/api/watcher/install", {})
        assert status == 409 and "could not turn on" in body["error"]
    finally:
        server.shutdown()


def test_the_routes_are_404_when_the_store_has_no_watcher(tmp_path: Path) -> None:
    server = make_server(Store(str(tmp_path / "c.db")), 0)
    threading.Thread(target=server.serve_forever, daemon=True).start()
    try:
        assert call(f"http://127.0.0.1:{server.server_port}/api/watcher")[0] == 404
    finally:
        server.shutdown()


def test_turn_off_by_the_job_that_started_this_store_says_the_store_stops_and_does_stop_the_job(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    # launchd started this store (it sets XPC_SERVICE_NAME to the job label): removing the job ends this process, so the route says so
    fake = FakeLaunchctl()
    server, base = serve(tmp_path, fake)
    try:
        monkeypatch.setenv("XPC_SERVICE_NAME", "app.margin.store.test1")
        assert call(f"{base}/api/watcher/install", {})[0] == 200
        status, body = call(f"{base}/api/watcher/remove", {})
        assert status == 200 and body == {"installed": False, "storeStops": True}
        deadline = time.time() + 5
        while ["bootout", "gui/501/app.margin.store.test1"] not in fake.calls and time.time() < deadline:
            time.sleep(0.05)
        assert ["bootout", "gui/501/app.margin.store.test1"] in fake.calls  # the job really was stopped, after the answer went out
    finally:
        server.shutdown()


def test_turn_off_from_a_store_the_watcher_did_not_start_does_not_claim_the_store_stops(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    fake = FakeLaunchctl()
    server, base = serve(tmp_path, fake)
    try:
        monkeypatch.delenv("XPC_SERVICE_NAME", raising=False)
        call(f"{base}/api/watcher/install", {})
        status, body = call(f"{base}/api/watcher/remove", {})
        assert status == 200 and body == {"installed": False}
    finally:
        server.shutdown()
