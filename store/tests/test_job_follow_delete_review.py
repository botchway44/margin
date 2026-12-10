"""W6 review fixes: a live job in a deleted chat's leftover folder never goes to trash; no link carries a job out of the data folder; the start-up
sweep only finishes a RECORDED delete; an in-flight run never pulls a job back into a deleted chat; project delete moves jobs last."""

import os
import shutil
from pathlib import Path

import pytest

from chatstore import jobmoves
from chatstore.workspaces import WorkspaceError
from test_job_follow_delete import World, project_with_chat
from test_workspace_ops import C


@pytest.fixture
def w(tmp_path: Path) -> World:
    return World(tmp_path)


def kept(w: World, job: str) -> bool:
    folder = w.folders.find(job)
    return folder is not None and (folder / "rules.md").exists() and w.dirs.trash not in folder.parents


def test_a_run_that_ends_after_the_chat_delete_does_not_pull_the_job_back(w: World) -> None:
    ws, chat = project_with_chat(w)
    job = w.job(chat)
    snapshot = dict(w.sched.book.get(job))  # what a run holds while it goes
    assert w.delete_chat(chat) == [job]
    w.folders.note_run(snapshot, {"started": 5.0, "status": "ok", "answer": "LATE", "steps": []})
    assert (w.dirs.workspace(ws) / "jobs" / job / "rules.md").exists() and not (w.dirs.chats / chat).exists()
    w.ops.delete(ws)
    assert kept(w, job)


def test_a_failed_detach_then_a_project_delete_never_trashes_a_live_job(w: World, monkeypatch: pytest.MonkeyPatch) -> None:
    ws, chat = project_with_chat(w)
    job = w.job(chat)
    real = os.rename

    def boom(src: str | os.PathLike[str], dst: str | os.PathLike[str]) -> None:
        raise PermissionError("busy")

    monkeypatch.setattr(jobmoves.os, "rename", boom)
    assert w.delete_chat(chat) == []
    monkeypatch.setattr(jobmoves.os, "rename", real)
    w.ops.delete(ws)
    assert kept(w, job) and w.folders.find(job) == w.dirs.me / "jobs" / job


def test_a_chat_delete_cut_off_before_detach_then_a_project_delete_loses_nothing(w: World) -> None:
    ws, chat = project_with_chat(w)
    job = w.job(chat)
    w.store.delete("conversations", [chat])  # the route stopped (or another thread is between the two steps)
    w.ops.delete(ws)
    w.sched.detach_chats([chat], w.ops.keeps_jobs)
    assert kept(w, job) and w.sched.book.get(job)["parent"] is None


def test_project_delete_without_a_scheduler_still_moves_a_leftover_job_to_me(tmp_path: Path) -> None:
    w = World(tmp_path)
    w.ops.detach_jobs = None
    ws, chat = project_with_chat(w)
    job = w.job(chat)
    w.store.delete("conversations", [chat])
    w.ops.delete(ws)
    assert kept(w, job) and w.folders.find(job) == w.dirs.me / "jobs" / job


def test_a_linked_project_jobs_folder_never_carries_a_job_out_of_the_data_folder(w: World, tmp_path: Path) -> None:
    ws, chat = project_with_chat(w)
    job = w.job(chat)
    outside = tmp_path / "outside"
    outside.mkdir()
    os.symlink(outside, w.dirs.workspace(ws) / "jobs")
    assert w.delete_chat(chat) == []  # refused: the job stays where it is
    assert os.listdir(outside) == [] and (w.dirs.chat_in(ws, chat) / "jobs" / job / "rules.md").exists()


def test_a_linked_me_jobs_folder_stops_a_project_delete(w: World, tmp_path: Path) -> None:
    ws, chat = project_with_chat(w)
    job = w.job(chat)
    w.delete_chat(chat)
    outside = tmp_path / "outside2"
    outside.mkdir()
    if w.dirs.me_jobs().exists():
        shutil.rmtree(w.dirs.me_jobs())
    w.dirs.me.mkdir(parents=True, exist_ok=True)
    os.symlink(outside, w.dirs.me_jobs())
    with pytest.raises(WorkspaceError):
        w.ops.delete(ws)
    assert os.listdir(outside) == [] and (w.dirs.workspace(ws) / "jobs" / job / "rules.md").exists()


def test_a_linked_jobs_root_is_not_scanned(w: World, tmp_path: Path) -> None:
    ws, chat = project_with_chat(w)
    outside = tmp_path / "elsewhere"
    (outside / "j-abcdef12").mkdir(parents=True)
    os.symlink(outside, w.dirs.workspace(ws) / "jobs")
    assert w.dirs.workspace(ws) / "jobs" not in w.dirs.job_roots()


def test_the_start_up_sweep_does_not_detach_a_chat_that_is_merely_missing_from_the_store(w: World) -> None:
    w.dirs.chats.joinpath(C).mkdir(parents=True)
    job = w.job(C)
    assert w.sched.detach_missing_chats(w.store, w.ops.keeps_jobs) == []
    assert w.sched.book.get(job)["parent"] == C
    assert w.sched.finish_recorded_detaches(w.store, w.ops.keeps_jobs) == 0  # nothing was recorded


def test_a_recorded_delete_is_finished_at_start(w: World) -> None:
    ws, chat = project_with_chat(w)
    job = w.job(chat)
    entry = jobmoves.record_intent(w.dirs, [chat])
    w.store.delete("conversations", [chat])  # cut off before detach
    assert w.sched.finish_recorded_detaches(w.store, w.ops.keeps_jobs) == 1
    assert w.sched.book.get(job)["parent"] is None and (w.dirs.workspace(ws) / "jobs" / job / "rules.md").exists()
    assert jobmoves.open_intents(w.dirs) == [] and entry


def test_a_recorded_delete_whose_chat_still_exists_is_closed_and_changes_nothing(w: World) -> None:
    ws, chat = project_with_chat(w)
    job = w.job(chat)
    jobmoves.record_intent(w.dirs, [chat])  # the delete never reached the store
    assert w.sched.finish_recorded_detaches(w.store, w.ops.keeps_jobs) == 1
    assert w.sched.book.get(job)["parent"] == chat and jobmoves.open_intents(w.dirs) == []


def test_a_project_delete_whose_chat_move_fails_keeps_the_project_and_its_jobs(w: World, monkeypatch: pytest.MonkeyPatch) -> None:
    ws, chat = project_with_chat(w)
    job = w.job(chat)
    w.delete_chat(chat)
    real = w.ops.move

    def failing(conv: str, to: str) -> dict:
        raise OSError("disk went away")

    monkeypatch.setattr(w.ops, "move", failing)
    with pytest.raises(OSError):
        w.ops.delete(ws)
    monkeypatch.setattr(w.ops, "move", real)
    assert (w.dirs.workspace(ws) / "jobs" / job / "rules.md").exists() and not (w.dirs.me / "jobs" / job).exists()
