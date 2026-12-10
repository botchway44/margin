"""W6 review round 2: the journal survives a torn line, ids never collide and it is compacted; a failing store check never stops a run end;
a job is kept by a workspace only if it is STILL a project after the delete."""
import json
import os
import threading
import time
from pathlib import Path

import pytest

from chatstore import jobmoves
from chatstore.workspaces import WorkspaceError
from test_job_follow_delete import World, project_with_chat
from test_workspace_ops import A, B, C


@pytest.fixture
def w(tmp_path):
    return World(tmp_path)


def kept(w, job):
    f = w.folders.find(job)
    return f is not None and (f / "rules.md").exists() and w.dirs.trash not in f.parents and w.dirs.root in f.parents


def where(w, job):
    return sorted(str(p.relative_to(w.dirs.root)) for p in w.dirs.root.rglob(job) if p.is_dir())


# ---- journal --------------------------------------------------------------------------------------

def test_torn_last_line_swallows_the_next_intent(w):
    """A crash mid-append leaves a line with no newline; the next intent is glued onto it and becomes unreadable."""
    ws, chat = project_with_chat(w)
    job = w.job(chat)
    j = w.dirs.job_detach_journal
    j.parent.mkdir(parents=True, exist_ok=True)
    j.write_text('{"op": "intent", "id": "1", "ch')  # torn write from an earlier crash
    jobmoves.record_intent(w.dirs, [chat])           # the real delete's record
    w.store.delete("conversations", [chat])          # ... then cut off before detach
    print("journal:", j.read_text())
    print("open intents:", jobmoves.open_intents(w.dirs))
    w.sched.finish_recorded_detaches(w.store, w.ops.keeps_jobs)
    assert w.sched.book.get(job)["parent"] is None, "recorded delete was never finished: its intent line was glued to a torn line"


def test_corrupt_and_garbage_lines_are_ignored(w):
    ws, chat = project_with_chat(w)
    job = w.job(chat)
    j = w.dirs.job_detach_journal
    j.parent.mkdir(parents=True, exist_ok=True)
    j.write_text('not json\n[1,2]\n{"op":"intent","id":5,"chats":["x"]}\n{"op":"intent","id":"z","chats":"' + chat + '"}\n{"op":"intent","id":"y","chats":[1,"../../etc"]}\n')
    w.sched.finish_recorded_detaches(w.store, w.ops.keeps_jobs)  # must not raise
    assert w.sched.book.get(job)["parent"] == chat and kept(w, job)


def test_replay_twice_is_harmless(w):
    ws, chat = project_with_chat(w)
    job = w.job(chat)
    jobmoves.record_intent(w.dirs, [chat])
    w.store.delete("conversations", [chat])
    j = w.dirs.job_detach_journal
    line = j.read_text()
    assert w.sched.finish_recorded_detaches(w.store, w.ops.keeps_jobs) == 1
    j.write_text(j.read_text() + line)  # the same intent line again (replayed / duplicated)
    assert w.sched.finish_recorded_detaches(w.store, w.ops.keeps_jobs) == 1
    assert kept(w, job) and w.sched.book.get(job)["parent"] is None


def test_id_reuse_chat_exists_again(w):
    """Delete recorded and the job could not move; the chat comes back (restore/sync) with the same id before start."""
    ws, chat = project_with_chat(w)
    job = w.job(chat)
    jobmoves.record_intent(w.dirs, [chat])
    w.store.delete("conversations", [chat])
    w.chat(chat)  # same id back
    assert w.sched.finish_recorded_detaches(w.store, w.ops.keeps_jobs) == 1
    assert w.sched.book.get(job)["parent"] == chat and kept(w, job)


def test_same_microsecond_ids_collide(w, monkeypatch):
    """Two deletes recorded in the same clock tick share an id: the first done closes the second's record."""
    ws, chat = project_with_chat(w)
    job = w.job(chat)
    monkeypatch.setattr(time, "time_ns", lambda: 1_700_000_000_000_000_000)
    first = jobmoves.record_intent(w.dirs, [C])       # another chat, finishes fine
    second = jobmoves.record_intent(w.dirs, [chat])   # this one is cut off
    w.store.delete("conversations", [chat])
    jobmoves.record_done(w.dirs, first)
    print("ids:", first, second, "open:", jobmoves.open_intents(w.dirs))
    assert jobmoves.open_intents(w.dirs) != [], "the cut-off delete's record was closed by another delete's done line"


def test_journal_grows_without_bound(w):
    ws, chat = project_with_chat(w)
    for _ in range(500):
        e = jobmoves.record_intent(w.dirs, [C])
        jobmoves.record_done(w.dirs, e)
    w.sched.finish_recorded_detaches(w.store, w.ops.keeps_jobs)
    lines = w.dirs.job_detach_journal.read_text().count("\n")
    print("lines after 500 closed deletes + a start:", lines)
    assert lines < 1000, "journal is never compacted"


# ---- crash between journal write and delete, through the real route order -----------------------

def test_crash_between_journal_and_store_delete(w):
    ws, chat = project_with_chat(w)
    job = w.job(chat)
    jobmoves.record_intent(w.dirs, [chat])  # then the process dies; the store delete never happened
    assert w.sched.finish_recorded_detaches(w.store, w.ops.keeps_jobs) == 1
    assert w.sched.book.get(job)["parent"] == chat and jobmoves.open_intents(w.dirs) == []
    assert w.folders.find(job) == w.dirs.chat_in(ws, chat) / "jobs" / job


# ---- locks --------------------------------------------------------------------------------------

def test_concurrent_chat_deletes_and_project_delete_no_deadlock_no_loss(tmp_path):
    lost, hung = [], []
    for round_ in range(20):
        (tmp_path / f"r{round_}").mkdir()
        w = World(tmp_path / f"r{round_}")
        ws, chat = project_with_chat(w)
        jobs = [w.job(chat, f"a{round_}"), w.job(B, f"b{round_}")]
        errors = []

        def chat_delete(conv):
            try:
                e = jobmoves.record_intent(w.dirs, [conv])
                w.store.delete("conversations", [conv])
                w.sched.detach_chats([conv], w.ops.keeps_jobs)
            except Exception as x:  # noqa
                errors.append(x)

        def project_delete():
            try:
                w.ops.delete(ws)
            except (WorkspaceError, OSError) as x:
                errors.append(x)

        ts = [threading.Thread(target=chat_delete, args=(A,)), threading.Thread(target=project_delete), threading.Thread(target=chat_delete, args=(B,))]
        for t in ts:
            t.start()
        for t in ts:
            t.join(10)
        if any(t.is_alive() for t in ts):
            hung.append(round_)
            continue
        w.sched.finish_recorded_detaches(w.store, w.ops.keeps_jobs)  # a restart
        for job in jobs:
            if not kept(w, job):
                lost.append((round_, job, where(w, job), [type(e).__name__ + str(e)[:60] for e in errors]))
    print("hung:", hung, "lost:", lost)
    assert not hung and not lost


# ---- bind_chats check failing -------------------------------------------------------------------

def test_store_check_raising_during_run_end(w):
    ws, chat = project_with_chat(w)
    job = w.job(chat)
    snapshot = dict(w.sched.book.get(job))
    assert w.delete_chat(chat) == [job]
    import sqlite3

    def boom(conv):
        raise sqlite3.OperationalError("database is locked")

    w.folders.bind_chats(boom)
    raised = None
    try:
        w.folders.note_run(snapshot, {"started": 5.0, "status": "ok", "answer": "LATE", "steps": []})
    except Exception as e:  # noqa
        raised = e
    print("raised:", repr(raised), "where:", where(w, job))
    assert kept(w, job) and w.folders.find(job) == w.dirs.workspace(ws) / "jobs" / job
    assert raised is None, "a failing store check escapes note_run (not caught: sqlite3.Error is not OSError)"


def test_store_check_wrong_true_renames_into_deleted_chat(w):
    """If the check says True (stale/raced answer), an in-flight run pulls the job back into the deleted chat folder."""
    ws, chat = project_with_chat(w)
    job = w.job(chat)
    snapshot = dict(w.sched.book.get(job))
    assert w.delete_chat(chat) == [job]
    w.folders.bind_chats(lambda conv: True)
    w.folders.note_run(snapshot, {"started": 5.0, "status": "ok", "answer": "LATE", "steps": []})
    print("where:", where(w, job))
    w.ops.delete(ws)
    assert kept(w, job)


# ---- move-last half state + duplicate ids --------------------------------------------------------

def test_move_last_failure_then_retry(w, monkeypatch):
    ws, chat = project_with_chat(w)
    job = w.job(chat)
    w.delete_chat(chat)
    real = os.rename
    calls = {"n": 0}

    def flaky(a, b):
        if "me/jobs" in str(b) and calls["n"] == 0:
            calls["n"] += 1
            raise PermissionError("busy")
        return real(a, b)

    monkeypatch.setattr(jobmoves.os, "rename", flaky)
    with pytest.raises(WorkspaceError):
        w.ops.delete(ws)
    print("after failed delete:", where(w, job), "project still:", w.ops.spaces.read(ws) is not None)
    assert kept(w, job)
    w.ops.delete(ws)  # retry
    assert kept(w, job) and w.folders.find(job) == w.dirs.me_jobs() / job


def test_same_job_id_twice_in_project_and_deleted_chat(w):
    ws, chat = project_with_chat(w)
    job = w.job(chat)
    dup = w.dirs.workspace(ws) / "jobs" / job
    dup.mkdir(parents=True)
    (dup / "rules.md").write_text("OTHER COPY")
    w.store.delete("conversations", [chat])
    moved = w.sched.detach_chats([chat], w.ops.keeps_jobs)
    print("detach:", moved)
    try:
        w.ops.delete(ws)
        res = "deleted"
    except WorkspaceError as e:
        res = "refused: " + str(e)[:120]
    print("project delete:", res, "where:", where(w, job))
    copies = [p for p in w.dirs.root.rglob(job) if p.is_dir() and (p / "rules.md").exists() and w.dirs.trash not in p.parents]
    assert len(copies) == 2, f"a copy was lost or trashed: {where(w, job)}"


def test_project_delete_then_job_in_me_and_leftover_same_id(w):
    """me/jobs already holds the same id as a leftover job in a deleted chat folder."""
    ws, chat = project_with_chat(w)
    job = w.job(chat)
    w.store.delete("conversations", [chat])
    other = w.dirs.me_jobs() / job
    other.mkdir(parents=True)
    (other / "rules.md").write_text("ME COPY")
    try:
        w.ops.delete(ws)
        res = "deleted"
    except WorkspaceError as e:
        res = "refused"
    print(res, where(w, job))
    copies = [p for p in w.dirs.root.rglob(job) if p.is_dir() and (p / "rules.md").exists() and w.dirs.trash not in p.parents]
    assert len(copies) == 2

def test_job_kept_by_a_workspace_that_stops_being_a_project(w):
    """An unnamed workspace shown as a project only because it holds 2 chats: delete one chat with a job -> job goes to that workspace's jobs/,
    which then is no longer a project (1 chat), so the person cannot see or delete the 'project' holding it."""
    ws = w.chat(A)
    w.chat(B)
    w.ops.move(B, ws)
    assert any(r["id"] == ws for r in w.ops.listing())  # visible: 2 chats
    job = w.job(A)
    w.store.delete("conversations", [A])
    w.sched.detach_chats([A], w.ops.keeps_jobs)
    print("job at:", w.folders.find(job).relative_to(w.dirs.root), "listed:", [r["id"] for r in w.ops.listing()])
    w.store.delete("conversations", [B])
    w.sched.detach_chats([B], w.ops.keeps_jobs)
    print("after B deleted, job at:", w.folders.find(job).relative_to(w.dirs.root), "listed:", [r["id"] for r in w.ops.listing()])
    assert any(r["id"] == ws for r in w.ops.listing()) or w.folders.find(job).parent == w.dirs.me_jobs(), "job held by an invisible workspace"
