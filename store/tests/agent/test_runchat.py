"""A scheduled run opened as a chat: shapes, idempotence, failures, the marker, and no mail in the notebook."""

import json
import threading
import urllib.error
import urllib.request
from pathlib import Path

import pytest

from chatstore.chatdirs import ChatDirs
from chatstore.db import Store
from chatstore.notebook import PRIVATE, Notebook
from chatstore.schedule import JobBook, Scheduler
from chatstore.server import make_server
from chatstore.updates import Updates

JOB = "j-0123abcd"
MAIL = "SECRET-MAIL-BODY from the boss"
STEPS = [
    {"tool": "gmail_read", "args": '{"account": "a@x.com", "id": "m9"}', "ok": True, "result": MAIL},
    {"tool": "sandbox_run", "args": '{"command": "ls"}', "ok": True, "result": "nums.txt"},
]


def setup(tmp_path: Path, record: dict | None = None):
    book = JobBook(tmp_path / "sched")
    book.save({"id": JOB, "name": "Morning mail", "prompt": "Summarise my unread mail", "schedule": "0 9 * * *", "created": 1, "enabled": True})
    rec = {"job": JOB, "started": 1_796_000_000.0, "finished": 1_796_000_030.0, "status": "ok", "trigger": "schedule",
           "answer": "Two emails need you.", "error": "", "steps": STEPS}
    book.add_run(JOB, record or rec)
    store = Store(str(tmp_path / "c.db"))
    sched = Scheduler(book, lambda job, stop: None, Updates(tmp_path / "u.json"))
    nb = Notebook(ChatDirs.at(tmp_path / "nb"))
    server = make_server(store, 0, scheduler=sched, notebook=nb)
    threading.Thread(target=server.serve_forever, daemon=True).start()
    return server, store, nb, f"http://127.0.0.1:{server.server_port}"


def post(base: str, body: dict) -> tuple[int, dict]:
    req = urllib.request.Request(base + "/api/schedule/run-chat", json.dumps(body).encode(), {"content-type": "application/json"})
    try:
        with urllib.request.urlopen(req) as r:
            return r.status, json.load(r)
    except urllib.error.HTTPError as e:
        return e.code, json.load(e)


def test_unknown_job_or_run_is_404(tmp_path: Path) -> None:
    server, store, _, base = setup(tmp_path)
    try:
        assert post(base, {"job": "j-ffffffff", "run": "1"})[0] == 404
        status, body = post(base, {"job": JOB, "run": "nope"})
        assert status == 404 and "run" in body["error"]
        assert post(base, {"job": JOB, "run": "../x"})[0] == 404
        assert post(base, {"job": JOB})[0] == 400
        assert store.all("conversations") == []
    finally:
        server.shutdown()


def test_creates_once_and_is_idempotent(tmp_path: Path) -> None:
    server, store, _, base = setup(tmp_path)
    try:
        stem = "1796000000000"
        s1, first = post(base, {"job": JOB, "run": stem})
        s2, second = post(base, {"job": JOB, "run": stem})
        assert (s1, s2) == (200, 200)
        assert first["created"] is True and second["created"] is False
        assert first["conversationId"] == second["conversationId"] == f"sched-{JOB}-{stem}"
        assert len(store.all("conversations")) == 1
        n = len(store.all("messages"))
        post(base, {"job": JOB, "run": stem})
        assert len(store.all("messages")) == n
    finally:
        server.shutdown()


def test_shapes_match_what_the_ui_stores(tmp_path: Path) -> None:
    server, store, _, base = setup(tmp_path)
    try:
        conv_id = post(base, {"job": JOB, "run": "1796000000000"})[1]["conversationId"]
        conv = store.get_many("conversations", [conv_id])[0]
        msgs = {m["id"]: m for m in store.query("messages", "convId", "eq", conv_id)}
        assert conv["name"].startswith("Morning mail")
        assert conv["currNode"] in msgs and isinstance(conv["lastModified"], int)
        assert conv["scheduledRun"] == {"job": JOB, "run": "1796000000000", "at": 1_796_000_000_000, "manual": False, "status": "ok", "steps": 2, "parentConvId": None, "parentTitle": None}
        assert conv["hiddenFromRecents"] is True
        root = next(m for m in msgs.values() if m["type"] == "root")
        assert root["parent"] is None and root["role"] == "system"
        # walk the tree from the root along children
        chain, cur = [], root
        while cur["children"]:
            assert len(cur["children"]) == 1
            cur = msgs[cur["children"][0]]
            assert cur["parent"] == chain[-1]["id"] if chain else cur["parent"] == root["id"]
            chain.append(cur)
        assert [m["role"] for m in chain] == ["system", "user", "assistant", "tool", "assistant", "tool", "assistant"]  # the system note (job block) sits between the root and the job's instructions
        assert chain[0]["content"].startswith("This chat is one run of a scheduled job.") and chain[1]["content"] == "Summarise my unread mail"
        assert all(m["convId"] == conv_id and isinstance(m["timestamp"], int) for m in msgs.values())
        stamps = [m["timestamp"] for m in [root, *chain]]
        assert stamps == sorted(stamps)
        calls = json.loads(chain[2]["toolCalls"])  # text, like the UI keeps it
        assert calls[0]["type"] == "function" and calls[0]["function"]["name"] == "gmail_read"
        assert json.loads(calls[0]["function"]["arguments"])["id"] == "m9"
        assert chain[3]["toolCallId"] == calls[0]["id"] and chain[3]["content"] == MAIL
        assert chain[-1]["content"] == "Two emails need you." and not chain[-1].get("toolCalls")
        assert conv["currNode"] == chain[-1]["id"]
    finally:
        server.shutdown()


def test_a_failed_run_shows_the_error_and_no_answer(tmp_path: Path) -> None:
    record = {"job": JOB, "id": "r-bad", "started": 1_796_000_000.0, "finished": 1_796_000_005.0, "status": "error", "trigger": "manual",
              "answer": "", "error": "the model finished without a report", "steps": STEPS[1:]}
    server, store, _, base = setup(tmp_path, record)
    try:
        status, body = post(base, {"job": JOB, "run": "r-bad"})  # the record's own id wins over the file stem
        assert status == 200 and body["conversationId"] == f"sched-{JOB}-r-bad"
        conv = store.get_many("conversations", [body["conversationId"]])[0]
        assert conv["scheduledRun"]["status"] == "error" and conv["scheduledRun"]["manual"] is True
        last = store.get_many("messages", [conv["currNode"]])[0]
        assert last["role"] == "assistant" and "without a report" in last["content"]
        assert "Two emails" not in last["content"]
    finally:
        server.shutdown()


def test_creating_the_chat_does_not_feed_the_notebook(tmp_path: Path) -> None:
    server, store, nb, base = setup(tmp_path)
    try:
        conv_id = post(base, {"job": JOB, "run": "1796000000000"})[1]["conversationId"]
        assert not (nb.dirs.chat(conv_id) / "notebook").exists()  # nothing written to the notebook by opening the run
        # and when the UI later syncs this chat, mail text is hidden exactly as for any chat
        ordered = sorted(store.query("messages", "convId", "eq", conv_id), key=lambda m: m["timestamp"])
        nb.sync(conv_id, [m for m in ordered if m["role"] != "system"])
        log = (nb.dirs.chat(conv_id) / "notebook" / "log.jsonl").read_text()
        assert MAIL not in log and PRIVATE in log
    finally:
        server.shutdown()


# ---- a run that is still going (C-123) ------------------------------------------------------------------------------

def running_record(steps: list[dict]) -> dict:
    return {"job": JOB, "started": 1_796_000_000.0, "status": "running", "trigger": "manual", "answer": "", "error": "", "steps": steps}


def messages_of(store: Store, conv_id: str) -> dict[str, dict]:
    return {m["id"]: m for m in store.all("messages") if m["convId"] == conv_id}


def test_running_run_is_not_a_failure(tmp_path: Path) -> None:
    server, store, _, base = setup(tmp_path, running_record(STEPS[:1]))
    try:
        _, body = post(base, {"job": JOB, "run": "1796000000000"})
        conv = store.get_many("conversations", [body["conversationId"]])[0]
        assert conv["scheduledRun"]["status"] == "running"
        final = messages_of(store, body["conversationId"])[conv["currNode"]]
        assert final["content"] == ""  # no fake answer, no "did not finish"
        assert "did not finish" not in json.dumps(store.all("messages"))
        assert sum(1 for m in store.all("messages") if m["role"] == "tool") == 1  # the call made so far is shown
    finally:
        server.shutdown()


def test_reopening_a_running_run_rebuilds_it_when_it_ends(tmp_path: Path) -> None:
    server, store, _, base = setup(tmp_path, running_record([]))
    try:
        _, first = post(base, {"job": JOB, "run": "1796000000000"})
        book = JobBook(tmp_path / "sched")
        book.add_run(JOB, running_record(STEPS))  # a step finished: still running
        _, mid = post(base, {"job": JOB, "run": "1796000000000"})
        assert mid["created"] is False
        assert sum(1 for m in store.all("messages") if m["role"] == "tool") == 2
        book.add_run(JOB, {**running_record(STEPS), "status": "ok", "finished": 1_796_000_030.0, "answer": "All done."})
        post(base, {"job": JOB, "run": "1796000000000"})
        conv = store.get_many("conversations", [first["conversationId"]])[0]
        msgs = messages_of(store, first["conversationId"])
        assert conv["scheduledRun"]["status"] == "ok"
        assert msgs[conv["currNode"]]["content"] == "All done."
        assert len([m for m in msgs.values() if m["role"] == "assistant" and m["content"] == "All done."]) == 1
        assert len(msgs) == 3 + 2 * 2 + 1  # root, system note, user, two steps, final: replaced, not duplicated
    finally:
        server.shutdown()


def test_a_continued_chat_is_never_overwritten_but_gets_the_answer(tmp_path: Path) -> None:
    server, store, _, base = setup(tmp_path, running_record(STEPS[:1]))
    try:
        _, first = post(base, {"job": JOB, "run": "1796000000000"})
        cid = first["conversationId"]
        conv = store.get_many("conversations", [cid])[0]
        final_id = conv["currNode"]
        reply = {"id": "mine", "convId": cid, "type": "text", "role": "user", "parent": final_id, "children": [], "content": "hello?", "timestamp": 5, "toolCalls": ""}
        store.put("messages", [reply, {**messages_of(store, cid)[final_id], "children": ["mine"]}])
        store.put("conversations", [{**conv, "currNode": "mine"}])
        JobBook(tmp_path / "sched").add_run(JOB, {**running_record(STEPS), "status": "ok", "finished": 1_796_000_030.0, "answer": "All done."})
        post(base, {"job": JOB, "run": "1796000000000"})
        now = store.get_many("conversations", [cid])[0]
        msgs = messages_of(store, cid)
        assert now["currNode"] == "mine" and msgs["mine"]["content"] == "hello?"
        assert msgs[final_id]["content"] == "All done." and msgs[final_id]["children"] == ["mine"]
    finally:
        server.shutdown()


@pytest.mark.parametrize("status,words", [("timeout", "too long"), ("busy", "busy"), ("interrupted", "closed"), ("stopped", "stopped"), ("skipped", "not run")])
def test_final_text_for_each_unfinished_status_is_plain(tmp_path: Path, status: str, words: str) -> None:
    rec = {"job": JOB, "started": 1_796_000_000.0, "finished": 1_796_000_030.0, "status": status, "trigger": "schedule", "answer": "", "error": "", "steps": []}
    server, store, _, base = setup(tmp_path, rec)
    try:
        _, body = post(base, {"job": JOB, "run": "1796000000000"})
        conv = store.get_many("conversations", [body["conversationId"]])[0]
        text = messages_of(store, body["conversationId"])[conv["currNode"]]["content"].lower()
        assert words in text and "did not finish (" not in text
    finally:
        server.shutdown()
