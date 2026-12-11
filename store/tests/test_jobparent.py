"""A scheduled job knows the chat that made it; a run chat links back; deleting the chat keeps the job (it moves to me/jobs)."""

import json
import threading
import urllib.error
import urllib.request
from pathlib import Path

from chatstore.db import Store
from chatstore.schedule import JobBook, Scheduler
from chatstore.server import make_server
from chatstore.updates import Updates

CHAT = "6f1c2d3e-aaaa-4bbb-8ccc-0123456789ab"


def boot(tmp_path: Path):
    store = Store(str(tmp_path / "c.db"))
    store.put("conversations", [{"id": CHAT, "name": "Spanish lessons", "lastModified": 5, "currNode": "m"}])
    sched = Scheduler(JobBook(tmp_path / "sched"), lambda job, stop: None, Updates(tmp_path / "u.json"))
    server = make_server(store, 0, {"http://127.0.0.1:8123"}, scheduler=sched)
    threading.Thread(target=server.serve_forever, daemon=True).start()
    return server, store, sched, f"http://127.0.0.1:{server.server_port}"


def call(base: str, path: str, body: dict | None = None, headers: dict | None = None) -> tuple[int, dict]:
    h = {"content-type": "application/json", **(headers or {})}
    req = urllib.request.Request(base + path, json.dumps(body).encode() if body is not None else None, h)
    try:
        with urllib.request.urlopen(req) as r:
            return r.status, json.load(r)
    except urllib.error.HTTPError as e:
        return e.code, json.load(e)


JOB = {"name": "Daily words", "prompt": "Teach me five words", "schedule": "every 2h"}


def test_create_with_parent_stores_it_and_lists_the_title(tmp_path: Path) -> None:
    server, _, _, base = boot(tmp_path)
    try:
        status, made = call(base, "/api/schedule/create", {**JOB, "parent": CHAT})
        assert status == 200 and made["job"]["parent"] == CHAT
        listed = call(base, "/api/schedule")[1]["jobs"][0]
        assert listed["parent"] == CHAT and listed["parentTitle"] == "Spanish lessons"
    finally:
        server.shutdown()


def test_no_parent_still_works_and_is_empty(tmp_path: Path) -> None:
    server, _, _, base = boot(tmp_path)
    try:
        status, made = call(base, "/api/schedule/create", JOB)
        assert status == 200 and made["job"]["parent"] is None
        assert call(base, "/api/schedule")[1]["jobs"][0]["parentTitle"] is None
    finally:
        server.shutdown()


def test_unsafe_or_unknown_parent_is_refused(tmp_path: Path) -> None:
    server, _, sched, base = boot(tmp_path)
    try:
        for bad in ["../../etc/passwd", "a/b", "x" * 200, 7, ["a"], "no-such-chat"]:
            status, answer = call(base, "/api/schedule/create", {**JOB, "parent": bad})
            assert status == 400 and answer["error"], bad
        assert sched.book.list() == []
    finally:
        server.shutdown()


def test_task_jobs_have_no_parent(tmp_path: Path) -> None:
    from chatstore.tasks import TaskBook

    sched = Scheduler(JobBook(tmp_path / "s"), lambda job, stop: None, Updates(tmp_path / "u.json"), tasks=TaskBook(tmp_path / "t.json"))
    assert sched.create("x", "do it", "in 30m", "never", task="t-00000000")["parent"] is None


def test_run_chat_links_back_and_carries_the_job_block(tmp_path: Path) -> None:
    server, store, sched, base = boot(tmp_path)
    try:
        job = call(base, "/api/schedule/create", {**JOB, "parent": CHAT})[1]["job"]
        sched.book.add_run(job["id"], {"job": job["id"], "started": 1_796_000_000.0, "finished": 1_796_000_030.0, "status": "ok", "trigger": "manual", "answer": "Hola", "error": "", "steps": []})
        run = sched.book.runs(job["id"], 1)[0]
        run_id = run.get("id") or str(int(run["started"] * 1000))
        opened = call(base, "/api/schedule/run-chat", {"job": job["id"], "run": run_id})[1]
        conv = store.get_many("conversations", [opened["conversationId"]])[0]
        assert conv["scheduledRun"]["parentConvId"] == CHAT
        assert conv["scheduledRun"]["parentTitle"] == "Spanish lessons"
        root = store.get_many("messages", [f"{opened['conversationId']}-sys"])[0]
        assert root["role"] == "system" and root["type"] == "system"  # the type the UI sends to the model (the root is never sent)
        assert job["id"] in root["content"] and CHAT in root["content"] and JOB["prompt"] in root["content"]
        assert root["content"].startswith("This chat is one run of a scheduled job.")  # the UI (RUN_JOB_BLOCK_START) recognises the note by this
    finally:
        server.shutdown()


def test_run_chat_of_a_job_with_no_parent_has_none(tmp_path: Path) -> None:
    server, store, sched, base = boot(tmp_path)
    try:
        job = call(base, "/api/schedule/create", JOB)[1]["job"]
        sched.book.add_run(job["id"], {"job": job["id"], "started": 1_796_000_000.0, "finished": 1_796_000_030.0, "status": "ok", "trigger": "manual", "answer": "x", "error": "", "steps": []})
        run = sched.book.runs(job["id"], 1)[0]
        opened = call(base, "/api/schedule/run-chat", {"job": job["id"], "run": run.get("id") or str(int(run["started"] * 1000))})[1]
        conv = store.get_many("conversations", [opened["conversationId"]])[0]
        assert conv["scheduledRun"]["parentConvId"] is None
    finally:
        server.shutdown()


def test_deleting_the_chat_keeps_its_jobs(tmp_path: Path) -> None:
    server, _, sched, base = boot(tmp_path)
    try:
        job = call(base, "/api/schedule/create", {**JOB, "parent": CHAT})[1]["job"]
        token = json.load(urllib.request.urlopen(urllib.request.Request(base + "/api/ui-token", headers={"Origin": "http://127.0.0.1:8123", "Sec-Fetch-Site": "same-origin"})))['token']
        assert call(base, "/api/conversations/delete", {"ids": [CHAT]}, {"x-margin-ui": token})[0] == 200
        listed = call(base, "/api/schedule")[1]["jobs"]
        assert [j["id"] for j in listed] == [job["id"]]
        assert listed[0]["parent"] is None and listed[0]["parentTitle"] is None  # the job keeps running and loses only the link (it moves to me/jobs, slice 3c)
    finally:
        server.shutdown()


def _chat_with_create(store: Store, conv: str, job_id: str, tool: str = "schedule_create") -> None:
    store.put("conversations", [{"id": conv, "name": conv, "lastModified": 1, "currNode": "x"}])
    store.put("messages", [
        {"id": f"{conv}-a", "convId": conv, "role": "assistant", "type": "text", "parent": "r", "children": [], "content": "", "timestamp": 1,
         "toolCalls": json.dumps([{"id": "c1", "function": {"name": tool, "arguments": "{}"}}])},
        {"id": f"{conv}-t", "convId": conv, "role": "tool", "type": "text", "parent": f"{conv}-a", "children": [], "toolCallId": "c1",
         "content": f"Created job {job_id}: Daily words", "timestamp": 2, "toolCalls": ""}])


def test_backfill_fills_only_what_it_finds_and_never_guesses(tmp_path: Path) -> None:
    from chatstore.jobparent import backfill_parents

    store = Store(str(tmp_path / "c.db"))
    jobs = [{"id": f"j-0000000{i}"} for i in range(1, 6)]
    jobs[3]["system"] = True
    _chat_with_create(store, "chat-one", "j-00000001")
    _chat_with_create(store, "chat-two", "j-00000002", tool="schedule_list")  # mentions the id, but did not create it
    _chat_with_create(store, "chat-a", "j-00000003")
    _chat_with_create(store, "chat-b", "j-00000003")  # two chats claim it: ambiguous, so left empty
    _chat_with_create(store, "chat-sys", "j-00000004")
    assert backfill_parents(store, jobs) == {"j-00000001": "chat-one"}
