"""The task list: what the assistant works on, what waits for the person, the rules about who may close what,
and a task sent to run in the background."""

import json
import os
import threading
import urllib.error
import urllib.request

import pytest

from chatstore import ed25519
from chatstore.approval import approve_message
from chatstore.db import Store
from chatstore.schedule import JobBook, RunResult, Scheduler
from chatstore.server import make_server
from chatstore.tasks import TaskBook, TaskError
from chatstore.updates import Updates

SECRET = bytes(range(32))


@pytest.fixture
def book(tmp_path):
    return TaskBook(tmp_path / "tasks.json")


def test_a_task_goes_todo_doing_review_done_and_review_needs_a_note(book):
    task = book.create("Summarise the report", "the one in /work", who="assistant")
    assert task["status"] == "todo" and task["createdBy"] == "assistant"
    assert book.update(task["id"], "assistant", status="doing")["status"] == "doing"
    with pytest.raises(TaskError, match="needs a note"):
        book.update(task["id"], "assistant", status="review")  # asking for review without saying what to check
    reviewed = book.update(task["id"], "assistant", status="review", note="Check the totals on page 2")
    assert reviewed["status"] == "review" and reviewed["note"] == "Check the totals on page 2"
    done = book.update(task["id"], "person", status="done", comment="looks right")
    assert done["status"] == "done" and [e["who"] for e in done["log"]] == ["assistant", "person"]


def test_the_assistant_cannot_close_or_delete_what_is_waiting_for_the_person(book):
    task = book.create("t")
    book.update(task["id"], "assistant", status="review", note="check")
    for status in ("done", "todo", "doing"):
        with pytest.raises(TaskError, match="only they can"):
            book.update(task["id"], "assistant", status=status)
    with pytest.raises(TaskError, match="only the person"):
        book.delete(task["id"], "assistant")
    sent_back = book.update(task["id"], "person", status="todo", comment="redo the totals")  # the person can send it back
    assert sent_back["status"] == "todo" and sent_back["log"][-1]["text"] == "redo the totals"
    book.update(task["id"], "person", status="done")
    with pytest.raises(TaskError, match="only the person can reopen"):
        book.update(task["id"], "assistant", status="todo")
    book.delete(task["id"], "person")
    assert book.list() == []


def test_text_is_plain_and_short_and_the_list_is_capped(book, tmp_path):
    task = book.create("t\x00\x07itle" + "x" * 500, "d" * 5000)
    assert len(task["title"]) == 120 and "\x00" not in task["title"] and len(task["details"]) == 2000
    with pytest.raises(TaskError):
        book.create("   ")
    with pytest.raises(TaskError, match="status must be"):
        book.update(task["id"], "assistant", status="finished")
    with pytest.raises(TaskError, match="who must"):
        book.update(task["id"], "root", title="x")
    for i in range(99):
        book.create(f"n{i}")
    with pytest.raises(TaskError, match="100"):
        book.create("one too many")
    assert oct(os.stat(tmp_path / "tasks.json").st_mode)[-3:] == "600"
    (tmp_path / "tasks.json").write_text("{broken")
    assert book.list() == []  # a damaged file is survived


# ---- a task sent to run in the background ------------------------------------------------------

def settle(sched):
    for t in list(sched.threads):
        t.join(5)


def scheduler(tmp_path, runner):
    sched = Scheduler(JobBook(tmp_path), runner, Updates(tmp_path / "updates.json"), tasks=TaskBook(tmp_path / "tasks.json"))
    sched.approver.register(ed25519.public_key(SECRET).hex())
    return sched


def approve(sched, job):
    return sched.approve(job["id"], job["fingerprint"], ed25519.sign(SECRET, approve_message(job["id"], job["fingerprint"])).hex())


def test_a_finished_background_run_puts_its_report_in_front_of_the_person(tmp_path):
    sched = scheduler(tmp_path, lambda job, stop: RunResult("ok", answer="Found 3 typos; fixed in /work/report.md"))
    task = sched.tasks.create("Proofread the report", "it is in /work/report.md", who="person")
    job = sched.create(task["title"], "do it", "in 30m", "never", task=task["id"])
    sched.tasks.link_job(task["id"], job["id"])
    assert sched.tasks.get(task["id"])["status"] == "doing"
    approve(sched, job)
    sched.run_now(job["id"])
    settle(sched)
    after = sched.tasks.get(task["id"])
    assert after["status"] == "review" and "3 typos" in after["note"] and after["job"] is None
    assert sched.book.get(job["id"])["enabled"] is False  # a job made for one task runs once
    titles = [u["title"] for u in sched.updates.list()["items"]]
    assert titles == ["Ready for your review: Proofread the report"]  # one update, not two


def test_a_failed_background_run_also_comes_back_for_review_saying_why(tmp_path):
    sched = scheduler(tmp_path, lambda job, stop: RunResult("error", error="the site refused the connection"))
    task = sched.tasks.create("Check the site")
    job = sched.create("Check the site", "do it", "in 30m", "never", task=task["id"])
    sched.tasks.link_job(task["id"], job["id"])
    approve(sched, job)
    sched.run_now(job["id"])
    settle(sched)
    after = sched.tasks.get(task["id"])
    assert after["status"] == "review" and "refused the connection" in after["note"] and after["note"].startswith("The background run failed")


# ---- over HTTP ----------------------------------------------------------------------------------

def serve(tmp_path, runner=lambda job, stop: RunResult("ok", answer="done")):
    sched = scheduler(tmp_path, runner)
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


def test_the_http_api_end_to_end_including_run_and_cancel(tmp_path):
    sched, send, server = serve(tmp_path)
    try:
        made = send("/api/tasks/create", {"title": "Write the summary", "details": "of the meeting", "who": "person"})[1]["task"]
        assert made["createdBy"] == "person" and send("/api/tasks")[1]["tasks"][0]["id"] == made["id"]
        # the assistant asks for review: the person gets an update; it cannot then close the task itself
        send("/api/tasks/update", {"id": made["id"], "status": "review", "note": "Check the dates"})
        assert [u["title"] for u in sched.updates.list()["items"]] == ["Ready for your review: Write the summary"]
        assert send("/api/tasks/update", {"id": made["id"], "status": "done"})[0] == 400
        assert send("/api/tasks/update", {"id": made["id"], "status": "done", "who": "person"})[1]["task"]["status"] == "done"
        # send a second task to the background: a job is made, unapproved; cancelling undoes it
        t2 = send("/api/tasks/create", {"title": "Look something up"})[1]["task"]
        ran = send("/api/tasks/run", {"id": t2["id"]})[1]
        assert ran["job"]["approved"] is False and ran["task"]["status"] == "doing" and ran["job"]["task"] == t2["id"]
        assert send("/api/tasks/run", {"id": t2["id"]})[0] == 400  # not twice
        assert send("/api/tasks/cancel-run", {"id": t2["id"]})[1]["task"]["status"] == "todo"
        assert sched.book.list() == []
        # and for real this time: approved, run, back for review with the report
        t3 = send("/api/tasks/create", {"title": "Third"})[1]["task"]
        job = send("/api/tasks/run", {"id": t3["id"]})[1]["job"]
        signature = ed25519.sign(SECRET, approve_message(job["id"], job["fingerprint"])).hex()
        assert send("/api/schedule/approve", {"id": job["id"], "fingerprint": job["fingerprint"], "signature": signature})[0] == 200
        assert send("/api/schedule/run", {"id": job["id"]})[0] == 200
        settle(sched)
        final = send("/api/tasks")[1]["tasks"]
        assert next(t for t in final if t["id"] == t3["id"])["status"] == "review"
        assert send("/api/tasks/delete", {"id": t3["id"]})[0] == 400  # the assistant cannot delete what is in review
        assert send("/api/tasks/delete", {"id": t3["id"], "who": "person"})[0] == 200
        assert send("/api/tasks/create", {"title": "x"}, )[0] == 200
        sent = urllib.request.Request(f"http://127.0.0.1:{server.server_port}/api/tasks/create", b"{}", {"content-type": "text/plain"})
        with pytest.raises(urllib.error.HTTPError) as refused:
            urllib.request.urlopen(sent)
        assert refused.value.code == 415
    finally:
        server.shutdown()


def test_a_stuck_task_asks_the_person_and_only_they_can_take_it_off_their_list(book):
    task = book.create("Book the flight", who="assistant")
    with pytest.raises(TaskError, match="question"):
        book.update(task["id"], "assistant", status="input")  # stuck, but no question asked
    asked = book.update(task["id"], "assistant", status="input", note="Window or aisle?")
    assert asked["status"] == "input" and asked["note"] == "Window or aisle?"
    with pytest.raises(TaskError):
        book.delete(task["id"], "assistant")  # it waits for the person
    answered = book.update(task["id"], "person", status="todo", comment="aisle")
    assert answered["status"] == "todo" and answered["log"][-1] == {**answered["log"][-1], "who": "person", "text": "aisle"}


def test_over_http_input_tells_the_person_and_a_task_can_be_scheduled_once(tmp_path):
    sched, send, server = serve(tmp_path)
    try:
        t = send("/api/tasks/create", {"title": "Reply to the recruiter", "source": "email from a recruiter at Acme"})[1]["task"]
        assert t["source"] == "email from a recruiter at Acme"
        send("/api/tasks/update", {"id": t["id"], "status": "input", "note": "Which day suits you for the call?"})
        assert [u["title"] for u in sched.updates.list()["items"]] == ["Needs your input: Reply to the recruiter"]
        later = send("/api/tasks/create", {"title": "Summarise the news"})[1]["task"]
        # a task runs once: a repeating schedule is refused
        assert send("/api/schedule/create", {"prompt": "summarise", "schedule": "every 1h", "task": later["id"]})[0] == 400
        made = send("/api/schedule/create", {"prompt": "summarise the news", "schedule": "in 2h", "task": later["id"]})[1]["job"]
        assert made["task"] == later["id"] and made["approved"] is False and made["name"] == "Summarise the news"
        now = next(x for x in send("/api/tasks")[1]["tasks"] if x["id"] == later["id"])
        assert now["status"] == "doing" and now["job"] == made["id"]
        assert send("/api/schedule/create", {"prompt": "again", "schedule": "in 3h", "task": later["id"]})[0] == 400  # not twice
        assert send("/api/schedule/create", {"prompt": "x", "schedule": "in 3h", "task": "t-00000000"})[0] == 400  # no such task
    finally:
        server.shutdown()


def test_a_task_opens_as_its_own_chat_the_person_can_continue(tmp_path):
    from chatstore.taskchat import open_task_chat
    store = Store(tmp_path / "chats.db")
    book = TaskBook(tmp_path / "tasks.json")
    task = book.create("Which address for the invoice?", "", "assistant", "scheduled job: x")
    book.update(task["id"], "assistant", status="input", note="Should I use billing@ or the home address?")
    first = open_task_chat(store, book, task["id"])
    assert first == {"conversationId": "task-" + task["id"], "created": True}
    again = open_task_chat(store, book, task["id"])
    assert again["created"] is False  # the same chat every time: a reply the person wrote is never overwritten
    conv = store.get_many("conversations", [first["conversationId"]])[0]
    assert conv["taskId"] == task["id"] and conv["hiddenFromRecents"] is True and conv["name"] == "Which address for the invoice?"
    messages = store.get_many("messages", [conv["currNode"]])
    assert "billing@" in messages[0]["content"] and messages[0]["role"] == "assistant"
    with pytest.raises(TaskError):
        open_task_chat(store, book, "t-ffffffff")


def test_over_http_open_leaves_out_the_done_tasks(tmp_path):
    _sched, send, server = serve(tmp_path)
    try:
        old = send("/api/tasks/create", {"title": "Old", "who": "person"})[1]["task"]
        send("/api/tasks/create", {"title": "Fresh", "who": "person"})
        send("/api/tasks/update", {"id": old["id"], "status": "done", "who": "person"})
        assert [t["title"] for t in send("/api/tasks?open=1")[1]["tasks"]] == ["Fresh"]
        assert len(send("/api/tasks")[1]["tasks"]) == 2
    finally:
        server.shutdown()
