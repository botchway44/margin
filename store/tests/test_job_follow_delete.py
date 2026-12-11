"""W6 (docs/plans/workspaces.md 6.5, 6.6): a deleted chat's scheduled jobs move to its project's `jobs/` (else `me/jobs/`) and a deleted project's jobs
move to `me/jobs/`. Real folders in tmp_path; nothing is lost, a failure rolls back, a name clash overwrites nothing."""

import json
import os
import threading
import urllib.request
from pathlib import Path

import pytest

from chatstore import ed25519
from chatstore.agent_run import AgentRunner
from chatstore.approval import approve_message
from chatstore.jobfolders import JobFolders
from chatstore.schedule import JobBook, RunResult, Scheduler
from chatstore.server import make_server
from chatstore.updates import Updates
from chatstore.workspaces import WorkspaceError
from test_jobfolders import sha, tree
from test_schedule import SECRET, Clock, FakeModel, FakeSandbox, settle
from test_workspace_ops import A, B, C, Rig


class World(Rig):
    def __init__(self, tmp: Path, runner=None) -> None:
        super().__init__(tmp)
        self.clock = Clock()
        self.folders = JobFolders(self.dirs)
        self.folders.bind_chats(lambda conv: self.store.get_many("conversations", [conv])[0] is not None)
        book = JobBook(tmp / "sched", folders=self.folders)
        self.sched = Scheduler(book, runner or (lambda job, stop: RunResult("ok", answer="did it")), Updates(tmp / "u.json", clock=self.clock), clock=self.clock)
        self.sched.approver.register(ed25519.public_key(SECRET).hex())
        self.ops.detach_jobs = lambda ids: self.sched.detach_chats(ids, self.ops.keeps_jobs)

    def job(self, parent: str | None, name: str = "Words") -> str:
        made = self.sched.create(name, "teach five words", "every 2h", parent=parent)
        fingerprint = made["fingerprint"]
        self.sched.approve(made["id"], fingerprint, ed25519.sign(SECRET, approve_message(made["id"], fingerprint)).hex())
        folder = self.folders.find(made["id"])
        assert folder is not None
        (folder / "rules.md").write_text(f"rules of {name}")
        (folder / "progress.md").write_text(f"progress of {name}")
        (folder / "notebook").mkdir(exist_ok=True)
        (folder / "notebook" / "runs.jsonl").write_text('{"run":"1","started":1.0,"status":"ok","report":"EARLIER-FACT"}\n')
        return made["id"]

    def delete_chat(self, conv: str) -> list[str]:
        self.store.delete("conversations", [conv])
        return self.sched.detach_chats([conv], self.ops.keeps_jobs)


@pytest.fixture
def w(tmp_path: Path) -> World:
    return World(tmp_path)


def project_with_chat(w: World) -> tuple[str, str]:
    w.chat(A)
    ws = w.ops.create("Spanish", A)
    w.chat(B)
    w.ops.move(B, ws)
    return ws, A


def test_deleting_a_chat_in_a_project_moves_its_job_to_the_projects_jobs_intact(w: World) -> None:
    ws, chat = project_with_chat(w)
    job = w.job(chat)
    before = tree(w.dirs.chat_in(ws, chat) / "jobs" / job)
    assert w.delete_chat(chat) == [job]
    now = w.dirs.workspace(ws) / "jobs" / job
    after = tree(now)
    assert set(after) == set(before) and all(after[name] == digest for name, digest in before.items() if name != "job.json")  # job.json is rewritten by the save
    assert not (w.dirs.chat_in(ws, chat) / "jobs" / job).exists() and not (w.dirs.me / "jobs" / job).exists()
    assert w.sched.book.get(job)["parent"] is None
    assert w.folders.find(job) == now and w.folders.where(w.sched.book.get(job)) == now
    assert w.sched.is_approved(w.sched.book.get(job))


def test_a_save_after_the_move_keeps_the_job_in_the_project(w: World) -> None:
    ws, chat = project_with_chat(w)
    job = w.job(chat)
    w.delete_chat(chat)
    w.sched.book.update(job, enabled=False)
    assert (w.dirs.workspace(ws) / "jobs" / job / "job.json").is_file() and not (w.dirs.me / "jobs" / job).exists()


def test_deleting_a_chat_in_no_project_moves_its_job_to_me(w: World) -> None:
    w.chat(A)
    job = w.job(A)
    w.delete_chat(A)
    assert (w.dirs.me / "jobs" / job / "rules.md").read_text() == "rules of Words"


def test_the_last_chat_of_a_plain_project_less_workspace_goes_to_me_but_a_named_project_keeps_it(w: World) -> None:
    w.chat(A)
    ws = w.ops.create("Alone", A)  # a named project with one chat: still a project
    job = w.job(A)
    w.delete_chat(A)
    assert (w.dirs.workspace(ws) / "jobs" / job / "job.json").is_file()


def test_deleting_a_project_moves_its_jobs_to_me(w: World) -> None:
    ws, chat = project_with_chat(w)
    job = w.job(chat)
    w.delete_chat(chat)
    kept = tree(w.dirs.workspace(ws) / "jobs" / job)
    w.ops.delete(ws)
    assert tree(w.dirs.me / "jobs" / job) == kept
    assert not w.dirs.workspace(ws).exists()
    assert w.folders.find(job) == w.dirs.me / "jobs" / job


def test_a_project_job_with_a_clash_in_me_stops_the_project_delete_and_loses_nothing(w: World) -> None:
    ws, chat = project_with_chat(w)
    job = w.job(chat)
    w.delete_chat(chat)
    (w.dirs.me / "jobs" / job).mkdir(parents=True)
    (w.dirs.me / "jobs" / job / "old.txt").write_text("already here")
    before = tree(w.dirs.workspace(ws) / "jobs" / job)
    with pytest.raises(WorkspaceError):
        w.ops.delete(ws)
    assert tree(w.dirs.workspace(ws) / "jobs" / job) == before
    assert (w.dirs.me / "jobs" / job / "old.txt").read_text() == "already here"


def test_a_chat_delete_with_a_clash_leaves_the_job_where_it_is_and_it_still_runs(w: World) -> None:
    ws, chat = project_with_chat(w)
    job = w.job(chat)
    (w.dirs.workspace(ws) / "jobs" / job).mkdir(parents=True)
    (w.dirs.workspace(ws) / "jobs" / job / "other.txt").write_text("someone else's")
    source = w.dirs.chat_in(ws, chat) / "jobs" / job
    before = tree(source)
    assert w.delete_chat(chat) == []
    assert tree(source) == before and (w.dirs.workspace(ws) / "jobs" / job / "other.txt").read_text() == "someone else's"
    assert w.sched.book.get(job)["parent"] == chat  # kept: nothing half done, and the job is in two folders so the store will not guess


def test_a_failure_half_way_rolls_every_move_back(w: World, monkeypatch: pytest.MonkeyPatch) -> None:
    ws, chat = project_with_chat(w)
    first, second = w.job(chat, "One"), w.job(chat, "Two")
    sources = {j: w.dirs.chat_in(ws, chat) / "jobs" / j for j in (first, second)}
    before = {j: tree(p) for j, p in sources.items()}
    real = os.rename
    calls: list[str] = []

    def flaky(src: str | os.PathLike[str], dst: str | os.PathLike[str]) -> None:
        calls.append(str(src))
        if len(calls) == 2:
            raise OSError("disk went away")
        real(src, dst)

    monkeypatch.setattr(os, "rename", flaky)
    assert w.delete_chat(chat) == []
    monkeypatch.setattr(os, "rename", real)
    assert {j: tree(p) for j, p in sources.items()} == before
    assert not (w.dirs.workspace(ws) / "jobs").exists() or not any((w.dirs.workspace(ws) / "jobs").iterdir())
    assert w.sched.book.get(first)["parent"] == chat  # nothing half done: the link stays, the jobs are findable
    assert sorted(w.sched.detach_chats([chat], w.ops.keeps_jobs)) == sorted([first, second])  # and the next try works


def test_a_failed_project_delete_rolls_back_and_trashes_nothing(w: World, monkeypatch: pytest.MonkeyPatch) -> None:
    ws, chat = project_with_chat(w)
    first, second = w.job(chat, "One"), w.job(chat, "Two")
    w.delete_chat(chat)
    root = w.dirs.workspace(ws) / "jobs"
    before = {j: tree(root / j) for j in (first, second)}
    real = os.rename
    n = [0]

    def flaky(src: str | os.PathLike[str], dst: str | os.PathLike[str]) -> None:
        n[0] += 1
        if n[0] == 2:
            raise OSError("disk went away")
        real(src, dst)

    monkeypatch.setattr(os, "rename", flaky)
    with pytest.raises(WorkspaceError):
        w.ops.delete(ws)
    monkeypatch.setattr(os, "rename", real)
    assert {j: tree(root / j) for j in (first, second)} == before and w.dirs.workspace(ws).exists()
    assert not (w.dirs.me / "jobs" / first).exists() and not (w.dirs.me / "jobs" / second).exists()
    w.ops.delete(ws)  # and it can be run again
    assert {j: tree(w.dirs.me / "jobs" / j) for j in (first, second)} == before


def test_startup_finishes_a_detach_that_was_cut_off(w: World) -> None:
    ws, chat = project_with_chat(w)
    job = w.job(chat)
    w.store.delete("conversations", [chat])  # the store stopped before detach_chats ran
    assert w.sched.detach_missing_chats(w.store, w.ops.keeps_jobs) == [job]
    assert (w.dirs.workspace(ws) / "jobs" / job / "job.json").is_file()


def test_the_rebuild_finds_a_project_job_and_leaves_it_there(w: World) -> None:
    ws, chat = project_with_chat(w)
    job = w.job(chat)
    w.delete_chat(chat)
    w.sched.book.file.unlink()
    report = w.sched.rebuild()
    assert [r["id"] for r in report["restored"]] == [job] and report["restored"][0]["parent"] is None
    assert (w.dirs.workspace(ws) / "jobs" / job / "job.json").is_file() and not (w.dirs.me / "jobs" / job).exists()


def test_two_runs_after_a_delete_resume_from_the_same_job_notebook(tmp_path: Path) -> None:
    model = FakeModel([{"content": "Second report."}, {"content": "Third report."}])
    w = World(tmp_path, runner=AgentRunner(model.url, FakeSandbox(), None))
    ws, chat = project_with_chat(w)
    job = w.job(chat)
    (w.dirs.workspace(ws) / "rules.md").write_text("PROJECT-RULES-4412")
    w.delete_chat(chat)
    w.sched.run_now(job)
    settle(w.sched)
    first = next(m["content"] for m in model.requests[0]["messages"] if m["role"] == "user")
    assert "EARLIER-FACT" in first and "rules of Words" in first and "progress of Words" in first and "PROJECT-RULES-4412" in first
    w.clock.t += 120
    w.sched.run_now(job)
    settle(w.sched)
    second = next(m["content"] for m in model.requests[1]["messages"] if m["role"] == "user")
    assert "EARLIER-FACT" in second and "Second report." in second and "rules of Words" in second
    assert (w.dirs.workspace(ws) / "jobs" / job / "notebook" / "runs.jsonl").read_text().count("\n") == 3
    assert not (w.dirs.me / "jobs" / job).exists()
    model.shutdown()


def test_the_delete_route_moves_the_job_to_the_project(w: World) -> None:
    ws, chat = project_with_chat(w)
    job = w.job(chat)
    server = make_server(w.store, 0, {"http://127.0.0.1:8123"}, scheduler=w.sched, chat_dirs=w.dirs)
    threading.Thread(target=server.serve_forever, daemon=True).start()
    try:
        base = f"http://127.0.0.1:{server.server_port}"
        token = json.load(urllib.request.urlopen(urllib.request.Request(base + "/api/ui-token", headers={"Origin": "http://127.0.0.1:8123", "Sec-Fetch-Site": "same-origin"})))['token']
        req = urllib.request.Request(base + "/api/conversations/delete", json.dumps({"ids": [chat]}).encode(), {"content-type": "application/json", "x-margin-ui": token})
        assert json.load(urllib.request.urlopen(req)) == {"ok": True}
        assert (w.dirs.workspace(ws) / "jobs" / job / "job.json").is_file()
        assert w.sched.book.get(job)["parent"] is None
    finally:
        server.shutdown()
