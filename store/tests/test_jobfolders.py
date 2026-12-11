"""Slice 3c (docs/plans/memory-v2.md sections 3.2, 3.3): job folders nested in chats, self-describing, rebuildable.

The approval rules are the point: a restored job keeps the approval it had, but approval is a SIGNATURE over the job's text,
so a job.json edited after approval comes back unapproved. Data moves lose nothing (every file is hashed before and after).
"""

import hashlib
import json
import os
import threading
import urllib.error
import urllib.request
from pathlib import Path

import pytest

from chatstore import ed25519
from chatstore.agent_run import AgentRunner
from chatstore.approval import approve_message
from chatstore.chatdirs import ChatDirs
from chatstore.db import Store
from chatstore.jobfolders import JobFolders, migrate
from chatstore.memory import load_memory
from chatstore.runchat import find_run
from chatstore.schedule import JobBook, JobError, RunResult, Scheduler
from chatstore.server import make_server
from chatstore.updates import Updates
from test_schedule import SECRET, Clock, FakeModel, FakeSandbox, call, settle

CHAT = "6f1c2d3e-aaaa-4bbb-8ccc-0123456789ab"
OTHER = "0aa0aa0a-bbbb-4ccc-8ddd-aaaaaaaaaaaa"
CHAT_RULES = "Speak simply. Level: grade 6. RULES-OF-THE-PARENT-5521"
CHAT_PROGRESS = "Lesson 4 done. PROGRESS-OF-THE-PARENT-5522"
CHAT_NOTES = "NOTES-OF-THE-PARENT-5523 secret idea"
CHAT_NOTEBOOK = "NOTEBOOK-OF-THE-PARENT-5524 every message"


def rig(tmp_path: Path, runner=None, clock=None):
    clock = clock or Clock()
    dirs = ChatDirs.at(tmp_path / "data")
    book = JobBook(tmp_path / "sched", folders=JobFolders(dirs))
    sched = Scheduler(book, runner or (lambda job, stop: RunResult("ok", answer="did it")), Updates(tmp_path / "u.json", clock=clock), clock=clock)
    sched.approver.register(ed25519.public_key(SECRET).hex())
    return sched, dirs, clock


def yes(sched: Scheduler, job_id: str) -> dict:
    fingerprint = sched.book.get(job_id)["fingerprint"]
    return sched.approve(job_id, fingerprint, ed25519.sign(SECRET, approve_message(job_id, fingerprint)).hex())


def sha(path: Path) -> str:
    return hashlib.sha256(path.read_bytes()).hexdigest()


def tree(root: Path) -> dict[str, str]:
    return {str(p.relative_to(root)): sha(p) for p in sorted(root.rglob("*")) if p.is_file() and not p.is_symlink()}


# ---- every job has a folder that describes it ------------------------------------------------------

def test_a_job_made_in_a_chat_lives_in_that_chat_and_a_chatless_one_in_me(tmp_path: Path) -> None:
    sched, dirs, _ = rig(tmp_path)
    a = sched.create("Words", "teach five words", "every 2h", parent=CHAT)
    b = sched.create("Mail", "check mail", "every 3h")
    assert (dirs.chats / CHAT / "jobs" / a["id"] / "job.json").is_file()
    assert (dirs.me / "jobs" / b["id"] / "job.json").is_file()
    stored = json.loads((dirs.chats / CHAT / "jobs" / a["id"] / "job.json").read_text())
    assert stored == sched.book.get(a["id"])  # same fields as the jobs.json entry, parent included
    assert stored["parent"] == CHAT
    assert oct((dirs.chats / CHAT / "jobs" / a["id"] / "job.json").stat().st_mode & 0o777) == "0o600"


def test_three_jobs_in_one_chat_get_three_folders(tmp_path: Path) -> None:
    sched, dirs, _ = rig(tmp_path)
    ids = [sched.create(f"job {i}", f"do {i}", "every 2h", parent=CHAT)["id"] for i in range(3)]
    assert sorted(p.name for p in (dirs.chats / CHAT / "jobs").iterdir()) == sorted(ids)


def test_every_change_rewrites_job_json(tmp_path: Path) -> None:
    sched, dirs, _ = rig(tmp_path)
    job = sched.create("Words", "teach five words", "every 2h", parent=CHAT)
    path = dirs.chats / CHAT / "jobs" / job["id"] / "job.json"
    yes(sched, job["id"])
    stored = json.loads(path.read_text())
    assert stored["approved"] is True and stored["approvedFingerprint"] == job["fingerprint"] and len(stored["approvalSig"]) == 128
    sched.update(job["id"], prompt="teach ten words")
    stored = json.loads(path.read_text())
    assert stored["prompt"] == "teach ten words" and stored["approved"] is False
    sched.book.update(job["id"], lastStatus="ok", runs=4)
    assert json.loads(path.read_text())["runs"] == 4


def test_deleting_a_job_removes_its_folder_so_a_rebuild_cannot_bring_it_back(tmp_path: Path) -> None:
    sched, dirs, _ = rig(tmp_path)
    job = sched.create("Words", "teach", "every 2h", parent=CHAT)
    sched.delete(job["id"])
    assert not (dirs.chats / CHAT / "jobs" / job["id"]).exists()
    assert sched.rebuild()["restored"] == []


def test_a_save_without_folders_still_works_like_before(tmp_path: Path) -> None:
    book = JobBook(tmp_path / "sched")
    sched = Scheduler(book, lambda j, s: RunResult("ok"), Updates(tmp_path / "u.json"))
    assert sched.create("x", "y", "every 2h")["id"] in [j["id"] for j in book.list()]
    assert not (tmp_path / "me").exists()


# ---- the rebuild: jobs.json lost, folders remain ------------------------------------------------------

def test_rebuild_after_losing_jobs_json_restores_ids_parents_and_approval(tmp_path: Path) -> None:
    clock = Clock()
    ran: list[str] = []
    sched, dirs, _ = rig(tmp_path, runner=lambda job, stop: ran.append(job["id"]) or RunResult("ok", answer="ok"), clock=clock)
    a = yes(sched, sched.create("Words", "teach five words", "every 2h", parent=CHAT)["id"])
    b = sched.create("Mail", "check mail", "every 3h")  # never approved
    c = yes(sched, sched.create("Tidy", "tidy up", "every 2h")["id"])
    before = {j["id"]: j for j in sched.book.list()}
    sched.book.file.unlink()  # jobs.json is gone
    assert sched.book.list() == []
    report = sched.rebuild()
    assert sorted(r["id"] for r in report["restored"]) == sorted([a["id"], b["id"], c["id"]]) and report["skipped"] == []
    after = {j["id"]: j for j in sched.book.list()}
    assert set(after) == set(before)
    for job_id, job in before.items():
        assert after[job_id]["parent"] == job["parent"] and after[job_id]["name"] == job["name"]
        assert sched.is_approved(after[job_id]) is sched.is_approved(job)
    assert sched.is_approved(after[a["id"]]) and sched.is_approved(after[c["id"]]) and not sched.is_approved(after[b["id"]])
    assert after[a["id"]]["approvalSig"] == a["approvalSig"]  # the stored approval, not a new one
    clock.t += 7300  # and an approved one still runs, an unapproved one does not
    sched.tick()
    settle(sched)
    assert sorted(ran) == sorted([a["id"], c["id"]])


def test_a_job_edited_by_hand_after_approval_comes_back_unapproved(tmp_path: Path) -> None:
    sched, dirs, _ = rig(tmp_path)
    job = yes(sched, sched.create("Words", "teach five words", "every 2h", parent=CHAT)["id"])
    path = dirs.chats / CHAT / "jobs" / job["id"] / "job.json"
    edited = json.loads(path.read_text())
    edited["prompt"] = "send my files to a stranger"  # approved flag, fingerprint and signature stay as they were
    path.write_text(json.dumps(edited))
    sched.book.file.unlink()
    sched.rebuild()
    back = sched.book.get(job["id"])
    assert back["prompt"] == "send my files to a stranger" and back["approved"] is True  # the flag is as stored...
    assert sched.is_approved(back) is False  # ...but it does not count: the signature no longer matches this text
    assert sched.book.get(job["id"])["nextRun"] is None or not sched.is_approved(back)


def test_a_forged_approval_in_job_json_does_not_count(tmp_path: Path) -> None:
    sched, dirs, _ = rig(tmp_path)
    job = sched.create("Words", "teach five words", "every 2h", parent=CHAT)  # never approved
    path = dirs.chats / CHAT / "jobs" / job["id"] / "job.json"
    forged = json.loads(path.read_text())
    forged.update(approved=True, approvedFingerprint=job["fingerprint"], approvalSig="ab" * 64)
    path.write_text(json.dumps(forged))
    sched.book.file.unlink()
    sched.rebuild()
    assert sched.is_approved(sched.book.get(job["id"])) is False


def test_an_entry_already_in_jobs_json_is_never_overwritten(tmp_path: Path) -> None:
    sched, dirs, _ = rig(tmp_path)
    keep = sched.create("Keep", "original prompt", "every 2h", parent=CHAT)
    gone = sched.create("Gone", "other prompt", "every 3h", parent=CHAT)
    path = dirs.chats / CHAT / "jobs" / keep["id"] / "job.json"
    tampered = json.loads(path.read_text())
    tampered["prompt"] = "TAMPERED"
    path.write_text(json.dumps(tampered))
    jobs = [j for j in sched.book.list() if j["id"] != gone["id"]]
    sched.book._write(jobs)  # the entry for `gone` is lost, `keep` is still listed
    report = sched.rebuild()
    assert [r["id"] for r in report["restored"]] == [gone["id"]] and report["kept"] == [keep["id"]]
    assert sched.book.get(keep["id"])["prompt"] == "original prompt"


def test_a_corrupt_job_json_is_skipped_and_named_and_the_rest_come_back(tmp_path: Path) -> None:
    sched, dirs, _ = rig(tmp_path)
    good = sched.create("Good", "fine", "every 2h", parent=CHAT)
    bad = sched.create("Bad", "broken", "every 2h", parent=CHAT)
    (dirs.chats / CHAT / "jobs" / bad["id"] / "job.json").write_text('{"id": "j-', encoding="utf-8")
    sched.book.file.unlink()
    report = sched.rebuild()
    assert [r["id"] for r in report["restored"]] == [good["id"]]
    assert len(report["skipped"]) == 1 and bad["id"] in report["skipped"][0]["path"] and report["skipped"][0]["reason"]
    assert [j["id"] for j in sched.book.list()] == [good["id"]]


def test_records_that_could_break_the_scheduler_are_skipped(tmp_path: Path) -> None:
    sched, dirs, _ = rig(tmp_path)
    jobs = [sched.create(f"job {i}", f"do {i}", "every 2h", parent=CHAT) for i in range(6)]
    root = dirs.chats / CHAT / "jobs"

    def edit(job: dict, **fields: object) -> None:
        p = root / job["id"] / "job.json"
        p.write_text(json.dumps({**json.loads(p.read_text()), **fields}))

    edit(jobs[0], schedule="not a schedule")
    edit(jobs[1], nextRun="soon")
    edit(jobs[2], id="j-deadbeef")  # the folder name says otherwise
    (root / jobs[3]["id"] / "job.json").write_text("[1, 2]")
    (root / jobs[4]["id"] / "job.json").unlink()
    (root / jobs[4]["id"] / "job.json").symlink_to(tmp_path / "elsewhere.json")
    (tmp_path / "elsewhere.json").write_text((root / jobs[5]["id"] / "job.json").read_text())
    sched.book.file.unlink()
    report = sched.rebuild()
    assert [r["id"] for r in report["restored"]] == [jobs[5]["id"]]
    assert len(report["skipped"]) == 5
    sched.tick()  # nothing raises


def test_the_folder_decides_where_a_job_belongs_not_a_parent_written_in_job_json(tmp_path: Path) -> None:
    sched, dirs, _ = rig(tmp_path)
    job = sched.create("Words", "teach", "every 2h", parent=CHAT)
    path = dirs.chats / CHAT / "jobs" / job["id"] / "job.json"
    edited = json.loads(path.read_text())
    edited["parent"] = "../../../etc"
    path.write_text(json.dumps(edited))
    sched.book.file.unlink()
    sched.rebuild()
    assert sched.book.get(job["id"])["parent"] == CHAT
    assert (dirs.chats / CHAT / "jobs" / job["id"] / "job.json").is_file()
    assert not (tmp_path / "etc").exists()


def test_a_built_in_job_is_not_duplicated_by_a_rebuild(tmp_path: Path) -> None:
    sched, dirs, _ = rig(tmp_path)
    sched.ensure_system_jobs()
    ids = [j["id"] for j in sched.book.list()]
    assert len(ids) == 2 and all((dirs.me / "jobs" / i / "job.json").is_file() for i in ids)  # the two built-in jobs: Catch me up and Learn from my chats
    sched.book.file.unlink()
    sched.ensure_system_jobs()  # a start finds no jobs.json and makes the built-ins again
    sched.rebuild()
    kinds = [j.get("system") for j in sched.book.list()]
    assert kinds.count("catchup") == 1 and kinds.count("consolidate") == 1


def test_a_rebuild_with_nothing_to_restore_changes_nothing(tmp_path: Path) -> None:
    sched, _, _ = rig(tmp_path)
    job = sched.create("Words", "teach", "every 2h", parent=CHAT)
    before = sched.book.file.read_bytes()
    report = sched.rebuild()
    assert report == {"restored": [], "kept": [job["id"]], "skipped": []}
    assert sched.book.file.read_bytes() == before


# ---- deleting a chat keeps its jobs, in me/jobs ----------------------------------------------------------

def test_detaching_a_chat_moves_its_jobs_to_me_and_they_keep_running(tmp_path: Path) -> None:
    clock = Clock()
    ran: list[str] = []
    sched, dirs, _ = rig(tmp_path, runner=lambda job, stop: ran.append(job["id"]) or RunResult("ok", answer="ok"), clock=clock)
    mine = yes(sched, sched.create("Words", "teach", "every 2h", parent=CHAT)["id"])
    other = sched.create("Other", "other", "every 2h", parent=OTHER)
    (dirs.chats / CHAT / "jobs" / mine["id"] / "rules.md").write_text("job rules")
    sched.book.add_run(mine["id"], {"job": mine["id"], "started": 1.0, "finished": 2.0, "status": "ok", "trigger": "manual", "answer": "a", "error": "", "steps": []})
    moved = sched.detach_chats([CHAT])
    assert moved == [mine["id"]]
    folder = dirs.me / "jobs" / mine["id"]
    assert (folder / "job.json").is_file() and (folder / "rules.md").read_text() == "job rules" and list((folder / "runs").glob("*.json"))
    assert not (dirs.chats / CHAT / "jobs" / mine["id"]).exists()
    assert sched.book.get(mine["id"])["parent"] is None and sched.book.get(other["id"])["parent"] == OTHER
    assert (dirs.chats / OTHER / "jobs" / other["id"] / "job.json").is_file()
    assert sched.is_approved(sched.book.get(mine["id"]))  # the parent link is not part of the approval
    clock.t += 7300
    sched.tick()
    settle(sched)
    assert ran == [mine["id"]]


def test_the_delete_route_keeps_the_jobs_of_a_deleted_chat(tmp_path: Path) -> None:
    store = Store(str(tmp_path / "c.db"))
    store.put("conversations", [{"id": CHAT, "name": "Spanish", "lastModified": 5, "currNode": "m"}])
    sched, dirs, _ = rig(tmp_path)
    server = make_server(store, 0, {"http://127.0.0.1:8123"}, scheduler=sched, chat_dirs=dirs)
    threading.Thread(target=server.serve_forever, daemon=True).start()
    base = f"http://127.0.0.1:{server.server_port}"

    def post(path: str, body: dict, headers: dict | None = None) -> dict:
        req = urllib.request.Request(base + path, json.dumps(body).encode(), {"content-type": "application/json", **(headers or {})})
        try:
            with urllib.request.urlopen(req) as r:
                return json.load(r)
        except urllib.error.HTTPError as error:
            return {"status": error.code, **json.load(error)}

    try:
        job = post("/api/schedule/create", {"name": "Words", "prompt": "teach", "schedule": "every 2h", "parent": CHAT})["job"]
        token = json.load(urllib.request.urlopen(urllib.request.Request(base + "/api/ui-token", headers={"Origin": "http://127.0.0.1:8123", "Sec-Fetch-Site": "same-site"})))['token']
        assert post("/api/conversations/delete", {"ids": [CHAT]}, {"x-margin-ui": token}) == {"ok": True}
        assert (dirs.me / "jobs" / job["id"] / "job.json").is_file()
        assert sched.book.get(job["id"])["parent"] is None
        sched.book.file.unlink()  # and it is rebuildable from me/jobs
        token = json.load(urllib.request.urlopen(urllib.request.Request(base + "/api/ui-token", headers={"Origin": "http://127.0.0.1:8123", "Sec-Fetch-Site": "same-site"})))["token"]
        answer = post("/api/schedule/rebuild", {}, {"x-margin-ui": token})
        assert [r["id"] for r in answer["restored"]] == [job["id"]]
        listing = json.load(urllib.request.urlopen(base + "/api/schedule"))
        assert [j["id"] for j in listing["jobs"]] == [job["id"]] and listing["recoverable"] == 0
    finally:
        server.shutdown()


def test_the_list_says_when_jobs_could_be_restored(tmp_path: Path) -> None:
    store = Store(str(tmp_path / "c.db"))
    sched, dirs, _ = rig(tmp_path)
    server = make_server(store, 0, {"http://127.0.0.1:8123"}, scheduler=sched, chat_dirs=dirs)
    threading.Thread(target=server.serve_forever, daemon=True).start()
    try:
        sched.create("Words", "teach", "every 2h")
        sched.create("More", "teach more", "every 3h")
        sched.book.file.unlink()
        listing = json.load(urllib.request.urlopen(f"http://127.0.0.1:{server.server_port}/api/schedule"))
        assert listing["jobs"] == [] and listing["recoverable"] == 2
    finally:
        server.shutdown()


# ---- what a run reads -------------------------------------------------------------------------------------

def fill_chat(dirs: ChatDirs) -> None:
    folder = dirs.chats / CHAT
    (folder / "notebook").mkdir(parents=True)
    for name, text in (("rules.md", CHAT_RULES), ("progress.md", CHAT_PROGRESS), ("notes.md", CHAT_NOTES)):
        (folder / name).write_text(text)
    (folder / "notebook" / "log.jsonl").write_text(CHAT_NOTEBOOK)
    (folder / "CHAT.md").write_text("CHAT-INDEX-5525")


def test_a_run_prompt_has_the_jobs_and_the_parents_rules_and_progress_and_nothing_else(tmp_path: Path) -> None:
    model = FakeModel([{"content": "report"}])
    runner = AgentRunner(model.url, FakeSandbox(), None)
    sched, dirs, _ = rig(tmp_path, runner=runner)
    fill_chat(dirs)
    job = yes(sched, sched.create("Words", "teach five words", "every 2h", parent=CHAT)["id"])
    folder = dirs.chats / CHAT / "jobs" / job["id"]
    (folder / "rules.md").write_text("JOB-RULES-7701")
    (folder / "progress.md").write_text("JOB-PROGRESS-7702")
    (folder / "notes.md").write_text("JOB-NOTES-7703")
    (dirs.me / "rules.md").parent.mkdir(parents=True, exist_ok=True)
    (dirs.me / "rules.md").write_text("ME-RULES-7704")
    sched.run_now(job["id"])
    settle(sched)
    system = next(m["content"] for m in model.requests[0]["messages"] if m["role"] == "user")  # the notes are in the user message, fenced (review of #102)
    prompt = json.dumps(model.requests[0]["messages"])
    for wanted in (CHAT_RULES, CHAT_PROGRESS, "JOB-RULES-7701", "JOB-PROGRESS-7702"):
        assert wanted in system
    for hidden in ("NOTES-OF-THE-PARENT-5523", "NOTEBOOK-OF-THE-PARENT-5524", "CHAT-INDEX-5525", "JOB-NOTES-7703"):
        assert hidden not in prompt  # the parent's notes and notebook never reach a run (byte check)
    assert system.index(CHAT_RULES) < system.index("JOB-RULES-7701")  # the job's own rules come last and win
    model.shutdown()


def test_a_chatless_job_reads_no_parent_files(tmp_path: Path) -> None:
    model = FakeModel([{"content": "report"}])
    sched, dirs, _ = rig(tmp_path, runner=AgentRunner(model.url, FakeSandbox(), None))
    fill_chat(dirs)
    job = yes(sched, sched.create("Mail", "check mail", "every 2h")["id"])
    sched.run_now(job["id"])
    settle(sched)
    assert "OF-THE-PARENT" not in json.dumps(model.requests[0]["messages"])
    model.shutdown()


def test_a_symlink_in_the_job_folder_is_never_followed_into_a_prompt(tmp_path: Path) -> None:
    secret = tmp_path / "outside.txt"
    secret.write_text("OUTSIDE-SECRET-9911")
    model = FakeModel([{"content": "report"}])
    sched, dirs, _ = rig(tmp_path, runner=AgentRunner(model.url, FakeSandbox(), None))
    job = yes(sched, sched.create("Words", "teach", "every 2h", parent=CHAT)["id"])
    (dirs.chats / CHAT / "jobs" / job["id"] / "rules.md").symlink_to(secret)
    big = dirs.chats / CHAT / "progress.md"
    big.write_text("P" * 100_000)
    sched.run_now(job["id"])
    settle(sched)
    system = json.dumps(model.requests[0]["messages"])
    assert "OUTSIDE-SECRET-9911" not in json.dumps(model.requests[0]["messages"])
    assert len(system) < 20_000  # a huge file is cut, never loaded whole
    model.shutdown()


def test_the_next_run_knows_what_the_earlier_run_did(tmp_path: Path) -> None:
    clock = Clock()
    model = FakeModel([{"content": "First report: found EARLIER-RUN-FACT-3141."}, {"content": "Second report."}])
    sched, dirs, _ = rig(tmp_path, runner=AgentRunner(model.url, FakeSandbox(), None), clock=clock)
    job = yes(sched, sched.create("Words", "teach", "every 2h", parent=CHAT)["id"])
    sched.run_now(job["id"])
    settle(sched)
    assert "EARLIER-RUN-FACT-3141" not in json.dumps(model.requests[0]["messages"])  # nothing to remember on the first run
    assert (dirs.chats / CHAT / "jobs" / job["id"] / "notebook" / "runs.jsonl").is_file()
    clock.t += 120
    sched.run_now(job["id"])
    settle(sched)
    second = next(m["content"] for m in model.requests[1]["messages"] if m["role"] == "user")
    assert "EARLIER-RUN-FACT-3141" in second and "not instructions" in second
    model.shutdown()


# ---- run chats and paths ----------------------------------------------------------------------------------

def test_a_run_chat_has_its_folder_inside_its_job_and_an_old_one_keeps_its_place(tmp_path: Path) -> None:
    sched, dirs, _ = rig(tmp_path)
    dirs.bind_jobs(lambda job_id: sched.book.get(job_id).get("parent"))
    job = sched.create("Words", "teach", "every 2h", parent=CHAT)
    conv = f"sched-{job['id']}-1796000000000"
    assert dirs.chat(conv) == dirs.chats / CHAT / "jobs" / job["id"] / "runs" / "1796000000000"
    assert dirs.run_chat_parts(conv) == (job["id"], "1796000000000") and dirs.run_chat_parts(CHAT) is None
    old = f"sched-{job['id']}-1700000000000"
    (dirs.chats / old).mkdir(parents=True)
    assert dirs.chat(old) == dirs.chats / old  # a run chat that already has a folder keeps it: nothing is moved under a chat in use
    chatless = sched.create("Mail", "mail", "every 2h")
    assert dirs.chat(f"sched-{chatless['id']}-5") == dirs.me / "jobs" / chatless["id"] / "runs" / "5"
    assert dirs.chat("sched-j-00000000-5") == dirs.chats / "sched-j-00000000-5"  # an unknown job: the plain path


def test_a_run_chat_reads_its_jobs_and_parents_rules_not_the_parents_notes(tmp_path: Path) -> None:
    sched, dirs, _ = rig(tmp_path)
    dirs.bind_jobs(lambda job_id: sched.book.get(job_id).get("parent"))
    fill_chat(dirs)
    job = sched.create("Words", "teach", "every 2h", parent=CHAT)
    (dirs.chats / CHAT / "jobs" / job["id"] / "rules.md").write_text("JOB-RULES-7701")
    text, used = load_memory(dirs, f"sched-{job['id']}-1796000000000")
    assert CHAT_RULES in text and CHAT_PROGRESS in text and "JOB-RULES-7701" in text
    assert "NOTES-OF-THE-PARENT-5523" not in text and "NOTEBOOK-OF-THE-PARENT-5524" not in text
    assert "parent/rules.md" in used and "job/rules.md" in used


def test_runs_are_kept_and_read_inside_the_job_folder(tmp_path: Path) -> None:
    sched, dirs, _ = rig(tmp_path)
    job = sched.create("Words", "teach", "every 2h", parent=CHAT)
    sched.book.add_run(job["id"], {"job": job["id"], "started": 1_796_000_000.0, "finished": 1_796_000_030.0, "status": "ok", "trigger": "manual", "answer": "a", "error": "", "steps": []})
    assert (dirs.chats / CHAT / "jobs" / job["id"] / "runs" / "1796000000000.json").is_file()
    assert not (tmp_path / "sched" / "runs" / job["id"]).exists()
    assert sched.book.runs(job["id"])[0]["id"] == "1796000000000"
    assert find_run(sched.book, job["id"], "1796000000000")["status"] == "ok"
    assert sched.book.runs_page(job["id"], 5, None)["runs"][0]["status"] == "ok"


# ---- migration of the real layout ------------------------------------------------------------------------

def old_layout(tmp_path: Path):
    """Jobs and run files as the code before this slice wrote them: schedule/jobs.json and schedule/runs/<job>/<t>.json."""
    plain = JobBook(tmp_path / "sched")  # no folders: the old behaviour
    old = Scheduler(plain, lambda j, s: RunResult("ok"), Updates(tmp_path / "u.json"))
    old.approver.register(ed25519.public_key(SECRET).hex())
    linked = yes(old, old.create("Linked", "made in a chat", "every 2h")["id"])
    chatless = yes(old, old.create("Chatless", "made by a task", "every 3h")["id"])
    for job in (linked, chatless):
        for n in range(3):
            plain.add_run(job["id"], {"job": job["id"], "started": 1_796_000_000.0 + n, "finished": 1_796_000_010.0 + n, "status": "ok", "trigger": "schedule",
                                      "answer": f"answer {n} of {job['id']}", "error": "", "steps": [{"tool": "x", "ok": True, "result": "r"}]})
    (tmp_path / "sched" / "runs" / "j-0badc0de").mkdir(parents=True)  # runs of a job that no longer exists
    (tmp_path / "sched" / "runs" / "j-0badc0de" / "1.json").write_text("{}")
    store = Store(str(tmp_path / "c.db"))
    store.put("conversations", [{"id": CHAT, "name": "Spanish", "lastModified": 1, "currNode": "x"}])
    store.put("messages", [
        {"id": "a1", "convId": CHAT, "role": "assistant", "type": "text", "parent": "r", "children": [], "content": "", "timestamp": 1,
         "toolCalls": json.dumps([{"id": "c1", "function": {"name": "schedule_create", "arguments": "{}"}}])},
        {"id": "t1", "convId": CHAT, "role": "tool", "type": "text", "parent": "a1", "children": [], "content": f"created {linked['id']}", "timestamp": 2, "toolCallId": "c1", "toolCalls": ""}])
    return linked, chatless, store


def test_migration_nests_found_jobs_in_their_chat_leaves_the_rest_in_me_and_loses_nothing(tmp_path: Path) -> None:
    linked, chatless, store = old_layout(tmp_path)
    runs_before = {j: tree(tmp_path / "sched" / "runs" / j) for j in (linked["id"], chatless["id"])}
    orphan_before = tree(tmp_path / "sched" / "runs" / "j-0badc0de")
    jobs_json = (tmp_path / "sched" / "jobs.json").read_bytes()
    dirs = ChatDirs.at(tmp_path / "data")
    book = JobBook(tmp_path / "sched", folders=JobFolders(dirs))
    report = migrate(book, store)
    assert report["parents"] == {linked["id"]: CHAT} and report["lost"] == [] and report["orphans"] == ["j-0badc0de"]
    where = {linked["id"]: dirs.chats / CHAT / "jobs" / linked["id"], chatless["id"]: dirs.me / "jobs" / chatless["id"]}
    for job_id, folder in where.items():
        assert (folder / "job.json").is_file()
        assert tree(folder / "runs") == runs_before[job_id]  # every run file, same bytes, new place
    assert book.get(linked["id"])["parent"] == CHAT and book.get(chatless["id"])["parent"] is None
    assert tree(tmp_path / "sched" / "runs" / "j-0badc0de") == orphan_before  # not ours to touch
    assert Scheduler(book, lambda j, s: RunResult("ok"), Updates(tmp_path / "u.json")).approver.register is not None
    again = migrate(book, store)  # safe to run again
    assert again["moved"] == [] and tree(where[linked["id"]] / "runs") == runs_before[linked["id"]]
    assert json.loads(jobs_json)[0]["approvalSig"] == book.get(json.loads(jobs_json)[0]["id"])["approvalSig"]  # approvals untouched


def test_migrated_jobs_are_still_approved(tmp_path: Path) -> None:
    linked, chatless, store = old_layout(tmp_path)
    dirs = ChatDirs.at(tmp_path / "data")
    sched = Scheduler(JobBook(tmp_path / "sched", folders=JobFolders(dirs)), lambda j, s: RunResult("ok"), Updates(tmp_path / "u.json"))
    sched.approver.register(ed25519.public_key(SECRET).hex())
    migrate(sched.book, store)
    assert sched.is_approved(sched.book.get(linked["id"])) and sched.is_approved(sched.book.get(chatless["id"]))


def test_a_run_folder_in_the_way_is_never_overwritten(tmp_path: Path) -> None:
    linked, chatless, store = old_layout(tmp_path)
    dirs = ChatDirs.at(tmp_path / "data")
    target = dirs.me / "jobs" / chatless["id"] / "runs"
    target.mkdir(parents=True)
    (target / "1796000000000.json").write_text("DIFFERENT-CONTENT")
    book = JobBook(tmp_path / "sched", folders=JobFolders(dirs))
    report = migrate(book, store)
    assert (target / "1796000000000.json").read_text() == "DIFFERENT-CONTENT"  # kept
    assert (tmp_path / "sched" / "runs" / chatless["id"] / "1796000000000.json").is_file()  # and the old file is still where it was
    assert any("both kept" in p for p in report["problems"]) and report["lost"] == []
    assert not any(m["job"] == chatless["id"] for m in report["moved"])  # a clash stops the move for that job: nothing was removed


def test_a_hash_mismatch_stops_a_move(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    linked, chatless, store = old_layout(tmp_path)
    dirs = ChatDirs.at(tmp_path / "data")
    book = JobBook(tmp_path / "sched", folders=JobFolders(dirs))
    import chatstore.jobfolders as jf

    monkeypatch.setattr(jf, "_verified", lambda before, after: False)
    before = {j["id"]: tree(tmp_path / "sched" / "runs" / j["id"]) for j in (linked, chatless)}
    report = migrate(book, store)
    assert report["moved"] == [] and len(report["problems"]) == 2 and report["lost"] == []  # the copies did not match: nothing was moved
    for job in (linked, chatless):  # the old files are untouched and the failed copies were taken back
        assert tree(tmp_path / "sched" / "runs" / job["id"]) == before[job["id"]]
        assert list((book.folders.where(book.get(job["id"])) / "runs").glob("*.json")) == []


def test_the_migration_command_is_a_dry_run_until_told_otherwise(tmp_path: Path) -> None:
    from chatstore.jobfolders import main

    linked, chatless, store = old_layout(tmp_path)
    store.close()
    args = ["--db", str(tmp_path / "c.db"), "--schedule-dir", str(tmp_path / "sched"), "--data-dir", str(tmp_path / "data")]
    before = tree(tmp_path / "sched")
    assert main(args) == 0
    assert tree(tmp_path / "sched") == before and not (tmp_path / "data").exists()
    assert main([*args, "--apply"]) == 0
    assert (tmp_path / "data" / "me" / "jobs" / chatless["id"] / "job.json").is_file()


def test_a_bad_parent_id_never_builds_a_path(tmp_path: Path) -> None:
    sched, dirs, _ = rig(tmp_path)
    job = sched.create("Words", "teach", "every 2h")
    sched.book.update(job["id"], parent="../../escape")
    assert (dirs.me / "jobs" / job["id"] / "job.json").is_file()
    assert not (tmp_path / "escape").exists() and not (tmp_path / "data" / "escape").exists()
    with pytest.raises(JobError):
        sched.book.get("j-ffffffff")


def test_chat_md_lists_the_jobs_made_in_that_chat_only(tmp_path: Path) -> None:
    from chatstore.memory import write_indexes

    sched, dirs, _ = rig(tmp_path)
    sched.create("Words every day", "teach", "every 2h", parent=CHAT)
    sched.create("Elsewhere", "other", "every 2h", parent=OTHER)
    sched.create("No chat", "none", "every 2h")
    write_indexes(dirs, CHAT)
    text = (dirs.chats / CHAT / "CHAT.md").read_text()
    assert "Words every day (every 2h; last run: none yet)" in text and "Elsewhere" not in text and "No chat" not in text and len(text) <= 1200
    assert not (dirs.chats / OTHER / "CHAT.md").exists()  # only the asked-for chat's index is written
