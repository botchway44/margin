"""Workspaces W4: what the Projects pages ask the store to do (docs/plans/workspaces.md sections 6.3 to 6.5, 7). Throwaway folders only; never ~/.margin,
never a running store."""

import json
from pathlib import Path

import pytest

from chatstore.chatdirs import ChatDirs
from chatstore.db import Store
from chatstore import workspace_routes
from chatstore.workspace_ops import WorkspaceOps
from chatstore.workspaces import ConversationRules, WorkspaceError, Workspaces

A, B, C = "aaaaaaaa-1111-4111-8111-111111111111", "bbbbbbbb-2222-4222-8222-222222222222", "cccccccc-3333-4333-8333-333333333333"


class Rig:
    def __init__(self, tmp: Path) -> None:
        self.tmp = tmp
        self.home = tmp / "home"
        self.home.mkdir(exist_ok=True)
        self.dirs = ChatDirs.at(tmp / "data")
        self.spaces = Workspaces(self.dirs, self.home)
        self.store = Store(str(tmp / "chats.db"))
        self.rules = ConversationRules(self.store, self.spaces)
        self.store.bind_rules(self.rules)
        self.dirs.bind_workspaces(self.rules.workspace_of)
        self.ops = WorkspaceOps(self.store, self.spaces, self.rules, self.dirs)

    def chat(self, conv: str, name: str = "", **more: object) -> str:
        self.store.put("conversations", [{"id": conv, "name": name or conv[:4], "lastModified": 1_700_000_000_000, **more}])
        folder = self.dirs.chat(conv)
        (folder / "work").mkdir(parents=True, exist_ok=True)
        (folder / "work" / "a.txt").write_text(f"file of {conv}")
        (folder / "rules.md").write_text(f"rules of {conv}")
        return self.ws_of(conv)

    def ws_of(self, conv: str) -> str:
        found = self.store.get_many("conversations", [conv])[0]
        assert found is not None
        return found["workspaceId"]

    def folder(self, name: str) -> Path:
        path = self.home / name
        path.mkdir(exist_ok=True)
        return path

    def at(self, ws: str, conv: str) -> Path:
        return self.dirs.chat_in(ws, conv)


@pytest.fixture
def rig(tmp_path: Path) -> Rig:
    return Rig(tmp_path)


# ---- visibility comes from facts (section 1) -----------------------------------------------------------------------

def test_a_chat_alone_is_invisible(rig: Rig):
    rig.chat(A)
    assert rig.ops.listing() == []


def test_a_folder_makes_it_a_project_and_a_second_chat_too(rig: Rig):
    ws = rig.chat(A, "First")
    rig.spaces.attach(ws, rig.folder("CS329Z"), "ask")
    rows = rig.ops.listing()
    assert [r["id"] for r in rows] == [ws] and rows[0]["name"] == "CS329Z" and rows[0]["folders"] == 1 and rows[0]["chats"] == 1
    other = rig.chat(B, "Second")
    rig.ops.move(B, ws)
    assert rig.ops.listing()[0]["chats"] == 2
    assert other != ws  # B had its own implicit workspace, which is gone now (nothing was left in it)
    assert not rig.dirs.workspace(other).exists()


def test_two_chats_alone_are_visible_without_folder_or_name(rig: Rig):
    ws = rig.chat(A, "One")
    rig.chat(B, "Two")
    rig.ops.move(B, ws)
    rows = rig.ops.listing()
    assert len(rows) == 1 and rows[0]["chats"] == 2 and rows[0]["name"] == "One"


# ---- make a project (6.3) -------------------------------------------------------------------------------------------------

def test_make_this_a_project_names_it_and_keeps_the_chat_where_it_is(rig: Rig):
    ws = rig.chat(A)
    made = rig.ops.promote(ws, "  Spanish class ")
    assert made == ws
    row = rig.ops.listing()[0]
    assert row["id"] == ws and row["name"] == "Spanish class" and row["project"] is True and row["chats"] == 1
    assert (rig.at(ws, A) / "work" / "a.txt").read_text() == f"file of {A}"


@pytest.mark.parametrize("bad", ["", "   ", "x" * 81, "line\nbreak"])
def test_a_project_name_is_one_short_line(rig: Rig, bad: str):
    ws = rig.chat(A)
    with pytest.raises(WorkspaceError):
        rig.ops.promote(ws, bad)


def test_new_project_from_a_chat_moves_the_chat_into_it(rig: Rig):
    old = rig.chat(A)
    ws = rig.ops.create("Taxes", A)
    assert ws != old and rig.ws_of(A) == ws
    assert (rig.at(ws, A) / "work" / "a.txt").exists() and not rig.at(old, A).exists()
    assert not rig.dirs.workspace(old).exists()  # the old implicit workspace is empty: gone to trash
    assert rig.ops.listing()[0]["name"] == "Taxes"


def test_new_project_alone_has_no_chat(rig: Rig):
    ws = rig.ops.create("Empty", None)
    assert rig.ops.listing()[0]["id"] == ws and rig.ops.listing()[0]["chats"] == 0


# ---- move (6.4) ---------------------------------------------------------------------------------------------------------------

def test_move_carries_every_file_and_the_workspace_id(rig: Rig):
    rig.chat(A)
    target = rig.ops.create("Proj", None)
    old = rig.ws_of(A)
    (rig.at(old, A) / "episodes").mkdir()
    (rig.at(old, A) / "episodes" / "node-01.md").write_text("n1")
    rig.ops.move(A, target)
    assert rig.ws_of(A) == target
    assert (rig.at(target, A) / "episodes" / "node-01.md").read_text() == "n1"
    assert (rig.at(target, A) / "work" / "a.txt").read_text() == f"file of {A}"
    assert not rig.at(old, A).exists()
    assert rig.dirs.chat(A) == rig.at(target, A)


def test_move_refuses_run_chats_unknown_targets_and_the_same_workspace(rig: Rig):
    ws = rig.chat(A)
    target = rig.ops.create("Proj", None)
    for conv, to in ((A, "nope"), (A, "me"), (A, ws), ("sched-j-aaaaaaaa-1700000000000", target), ("task-t1a2b3c4", target), ("missing-chat", target)):
        with pytest.raises(WorkspaceError):
            rig.ops.move(conv, to)
    assert rig.ws_of(A) == ws


def test_move_refuses_a_target_that_already_holds_a_folder_of_that_name(rig: Rig):
    rig.chat(A)
    target = rig.ops.create("Proj", None)
    rig.at(target, A).mkdir(parents=True)
    with pytest.raises(WorkspaceError):
        rig.ops.move(A, target)
    assert rig.ws_of(A) != target


def test_move_resets_a_cwd_the_new_project_does_not_have(rig: Rig):
    src = rig.folder("src")
    ws = rig.chat(A, cwd=str(src.resolve()))
    rig.spaces.attach(ws, src, "always")
    target = rig.ops.create("Other", None)
    result = rig.ops.move(A, target)
    assert result["cwdReset"] is True
    assert "cwd" not in rig.store.get_many("conversations", [A])[0]


def test_move_keeps_a_cwd_the_new_project_also_has(rig: Rig):
    src = rig.folder("src")
    ws = rig.chat(A, cwd=str(src.resolve()))
    target = rig.ops.create("Other", None)
    rig.spaces.attach(target, src, "ask")
    assert rig.ops.move(A, target)["cwdReset"] is False
    assert rig.store.get_many("conversations", [A])[0]["cwd"] == str(src.resolve())
    assert ws != target


def test_a_project_left_with_no_chats_stays(rig: Rig):
    rig.chat(A)
    first = rig.ops.create("One", A)
    second = rig.ops.create("Two", None)
    rig.ops.move(A, second)
    assert rig.dirs.workspace(first).exists()
    assert {r["id"] for r in rig.ops.listing()} == {first, second}


def test_a_move_that_crashed_after_the_rename_is_finished_at_start(rig: Rig):
    rig.chat(A)
    target = rig.ops.create("Proj", None)
    old = rig.ws_of(A)
    journal = rig.dirs.root / "migrations" / "moves.jsonl"
    journal.parent.mkdir(parents=True, exist_ok=True)
    journal.write_text(json.dumps({"op": "intent", "id": "m1", "conv": A, "from": old, "to": target}) + "\n")
    rig.at(target, A).parent.mkdir(parents=True)
    rig.at(old, A).rename(rig.at(target, A))  # the crash: renamed, database and journal not finished
    assert rig.ws_of(A) == old
    assert rig.ops.recover() == 1
    assert rig.ws_of(A) == target and (rig.at(target, A) / "work" / "a.txt").exists()
    assert json.loads(journal.read_text().splitlines()[-1])["op"] == "done"
    assert rig.ops.recover() == 0


def test_a_move_that_crashed_before_the_rename_is_finished_at_start(rig: Rig):
    rig.chat(A)
    target = rig.ops.create("Proj", None)
    old = rig.ws_of(A)
    journal = rig.dirs.root / "migrations" / "moves.jsonl"
    journal.parent.mkdir(parents=True, exist_ok=True)
    journal.write_text(json.dumps({"op": "intent", "id": "m1", "conv": A, "from": old, "to": target}) + "\n")
    assert rig.ops.recover() == 1
    assert rig.ws_of(A) == target and rig.at(target, A).is_dir() and not rig.at(old, A).exists()


# ---- delete (6.5) ---------------------------------------------------------------------------------------------------------------

def test_deleting_a_project_keeps_each_chat_as_its_own_chat(rig: Rig):
    rig.chat(A, "Alpha")
    ws = rig.ops.create("Proj", A)
    rig.chat(B, "Beta")
    rig.ops.move(B, ws)
    outside = rig.folder("keepme")
    (outside / "x.txt").write_text("mine")
    rig.spaces.attach(ws, outside, "always")
    (rig.dirs.workspace(ws) / "notes.md").write_text("project notes")
    result = rig.ops.delete(ws)
    assert result == {"kept": 2, "trashed": result["trashed"]}
    for conv in (A, B):
        new = rig.ws_of(conv)
        assert new != ws and new.startswith("c-")
        assert (rig.at(new, conv) / "work" / "a.txt").read_text() == f"file of {conv}"
        assert rig.spaces.read(new).project is False and rig.spaces.folders(new) == []
    assert rig.ws_of(A) != rig.ws_of(B)
    assert not rig.dirs.workspace(ws).exists()
    assert (outside / "x.txt").read_text() == "mine"  # an attached folder is never touched
    assert any(p.read_text() == "project notes" for p in rig.dirs.trash.rglob("notes.md"))
    assert rig.ops.listing() == []


def test_a_delete_that_stopped_halfway_can_be_run_again(rig: Rig):
    rig.chat(A)
    ws = rig.ops.create("Proj", A)
    rig.chat(B)
    rig.ops.move(B, ws)
    rig.ops.move(A, rig.ops.create("Else", None))  # one chat is already gone from it
    assert rig.ops.delete(ws)["kept"] == 1


def test_a_project_that_holds_scheduled_jobs_moves_them_to_me_when_deleted(rig: Rig):
    ws = rig.ops.create("Proj", None)
    job = rig.dirs.workspace(ws) / "jobs" / "j-aaaaaaaa"
    job.mkdir(parents=True)
    (job / "rules.md").write_text("keep me")
    rig.ops.delete(ws)
    assert (rig.dirs.me / "jobs" / "j-aaaaaaaa" / "rules.md").read_text() == "keep me" and not rig.dirs.workspace(ws).exists()


def test_delete_refuses_me_and_unknown(rig: Rig):
    for ws in ("me", "nope", "../x"):
        with pytest.raises(WorkspaceError):
            rig.ops.delete(ws)


# ---- the folders of a project (Q5) ----------------------------------------------------------------------------------------------

def test_detach_removes_the_folder_and_its_grant_and_never_touches_the_folder(rig: Rig):
    ws = rig.ops.create("Proj", None)
    folder = rig.folder("CS329Z")
    (folder / "k.txt").write_text("keep")
    rig.spaces.attach(ws, folder, "always")
    (rig.dirs.workspace(ws) / "notes").mkdir()
    (rig.dirs.workspace(ws) / "notes" / "CS329Z.md").write_text("about it")
    rig.ops.detach(ws, str(folder))
    assert rig.spaces.folders(ws) == []
    assert (folder / "k.txt").read_text() == "keep"
    assert not (rig.dirs.workspace(ws) / "notes" / "CS329Z.md").exists()
    assert (rig.dirs.workspace(ws) / "history").is_dir() and any((rig.dirs.workspace(ws) / "history").iterdir())
    with pytest.raises(WorkspaceError):
        rig.ops.detach(ws, str(folder))


def test_the_detail_lists_chats_folders_and_where_else_a_folder_is_attached(rig: Rig):
    rig.chat(A, "Alpha")
    one = rig.ops.create("One", A)
    two = rig.ops.create("Two", None)
    shared = rig.folder("shared")
    rig.spaces.attach(one, shared, "always")
    rig.spaces.attach(two, shared, "ask")
    detail = rig.ops.detail(one)
    assert detail["name"] == "One" and [c["id"] for c in detail["chats"]] == [A]
    folder = detail["folders"][0]
    assert folder["access"] == "always" and folder["status"] == "ok" and folder["label"] == "shared"
    assert folder["alsoIn"] == [{"id": two, "name": "Two"}]


def test_a_missing_folder_is_the_one_status_of_the_row(rig: Rig):
    ws = rig.ops.create("Proj", None)
    gone = rig.folder("gone")
    rig.spaces.attach(ws, gone, "ask")
    assert rig.ops.listing()[0]["problem"] is None
    gone.rmdir()
    assert rig.ops.listing()[0]["problem"] == "Folder missing"


def test_for_chat_names_the_project_of_a_chat_only_when_it_is_visible(rig: Rig):
    ws = rig.chat(A)
    assert rig.ops.of_chat(A) is None
    rig.ops.promote(ws, "Named")
    assert rig.ops.of_chat(A) == {"id": ws, "name": "Named", "project": True}


def test_leaving_a_project_makes_the_chat_a_chat_of_its_own_with_every_file(rig: Rig):
    rig.chat(A)
    rig.chat(B)
    project = rig.ops.create("Course", A)
    rig.ops.move(B, project)
    out = rig.ops.leave(B)
    fresh = rig.ws_of(B)
    assert out["to"] == fresh != project
    assert (rig.at(fresh, B) / "work" / "a.txt").read_text() == f"file of {B}"
    assert not rig.at(project, B).exists()
    assert [(r["id"], r["chats"]) for r in rig.ops.listing()] == [(project, 1)]  # the project goes on with the other chat; the lone chat is invisible


def test_leave_refuses_a_chat_that_is_not_in_a_project(rig: Rig):
    rig.chat(A)
    with pytest.raises(WorkspaceError):
        rig.ops.leave(A)


# ---- review fixes (PR #144): each was a real problem, shown red first ---------------------------------------------------------------------------

T = "task-0001"


def test_detach_resets_the_working_folder_of_every_chat_that_used_it(rig: Rig):
    ws = rig.chat(A)
    f = rig.folder("Secret")
    rig.spaces.attach(ws, f, "always")
    doc = rig.store.get_many("conversations", [A])[0]
    rig.store.put("conversations", [{**doc, "cwd": str(f)}])
    rig.chat(B)
    rig.ops.move(B, ws)
    _, reset = rig.ops.detach(ws, str(f))
    assert reset == [A]
    assert "cwd" not in rig.store.get_many("conversations", [A])[0]
    assert "cwd" not in rig.store.get_many("conversations", [B])[0]


def test_detach_leaves_a_working_folder_that_is_elsewhere_alone(rig: Rig):
    ws = rig.chat(A)
    f, g = rig.folder("Secret"), rig.folder("Other")
    rig.spaces.attach(ws, f, "always")
    rig.spaces.attach(ws, g, "ask")
    doc = rig.store.get_many("conversations", [A])[0]
    rig.store.put("conversations", [{**doc, "cwd": str(g.resolve())}])
    assert rig.ops.detach(ws, str(f))[1] == []
    assert rig.store.get_many("conversations", [A])[0]["cwd"] == str(g.resolve())


def test_a_reader_during_a_move_never_makes_the_old_folder_again(rig: Rig, monkeypatch):
    ws = rig.chat(A)
    other = rig.chat(B)
    rig.ops.promote(other, "P")
    real = WorkspaceOps._rehome
    seen = {}

    def spy(self, conv, to, frm):
        seen["work"] = rig.dirs.work(conv)  # what a request that arrives between the rename and the database write gets
        return real(self, conv, to, frm)

    monkeypatch.setattr(WorkspaceOps, "_rehome", spy)
    rig.ops.move(A, other)
    assert str(seen["work"]).startswith(str(rig.dirs.workspace(other)))
    assert not rig.dirs.workspace(ws).exists()  # the emptied implicit workspace was tidied, not recreated
    assert rig.dirs.work(A).is_dir() and str(rig.dirs.work(A)).startswith(str(rig.dirs.workspace(other)))


def test_the_hold_is_always_let_go(rig: Rig, monkeypatch):
    rig.chat(A)
    other = rig.chat(B)
    rig.ops.promote(other, "P")

    def boom(self, conv, to, frm):
        raise OSError("disk")

    monkeypatch.setattr(WorkspaceOps, "_rehome", boom)
    with pytest.raises(OSError):
        rig.ops.move(A, other)
    assert rig.dirs._held == {}


def test_a_new_project_for_a_chat_is_not_left_empty_when_the_move_fails(rig: Rig, monkeypatch):
    rig.chat(A)

    def fail(self, conv, to, rollback):
        raise OSError("disk")

    monkeypatch.setattr(WorkspaceOps, "_move", fail)
    with pytest.raises(OSError):
        rig.ops.create("New", A)
    assert rig.ops.listing() == []


def _trashed_files(rig: Rig) -> list[Path]:
    return [p for p in rig.dirs.trash.rglob("a.txt")] if rig.dirs.trash.exists() else []


def test_a_new_project_whose_move_fails_after_the_rename_gives_the_chat_back(rig: Rig, monkeypatch):
    old = rig.chat(A)
    real = WorkspaceOps._tidy

    def tidy(self, ws):
        if ws == old:
            raise OSError("rename failed while tidying")
        return real(self, ws)

    monkeypatch.setattr(WorkspaceOps, "_tidy", tidy)
    with pytest.raises(OSError):
        rig.ops.create("New", A)
    monkeypatch.undo()
    assert rig.ws_of(A) == old  # the chat's own workspace again, not the project that was thrown away
    assert (rig.at(old, A) / "work" / "a.txt").read_text() == f"file of {A}" and (rig.at(old, A) / "rules.md").exists()
    assert _trashed_files(rig) == []
    assert rig.ops.recover() == 0  # the undo closed the move: nothing is left to push the chat forward again
    assert rig.ws_of(A) == old


def test_a_new_project_that_holds_the_chat_is_kept_when_the_undo_fails_too(rig: Rig, monkeypatch):
    old = rig.chat(A)
    real = WorkspaceOps._finish

    def finish(self, conv, frm, to):
        if frm == old:  # forward: the folder moves, then the database write fails
            self.dirs.chat_in(to, conv).parent.mkdir(parents=True, exist_ok=True)
            self.dirs.chat_in(frm, conv).rename(self.dirs.chat_in(to, conv))
            raise OSError("disk full")
        raise OSError("disk still full")  # the undo

    monkeypatch.setattr(WorkspaceOps, "_finish", finish)
    with pytest.raises(OSError):
        rig.ops.create("New", A)
    monkeypatch.setattr(WorkspaceOps, "_finish", real)
    project = next(ws for ws in rig.spaces.ids() if ws != old)
    assert (rig.at(project, A) / "work" / "a.txt").exists() and _trashed_files(rig) == []
    assert rig.ops.recover() == 1  # the start finishes the cut-off move forward
    assert rig.ws_of(A) == project and (rig.at(project, A) / "rules.md").exists()


def test_recovering_a_move_to_a_project_that_is_gone_leaves_the_chat_where_it_is(rig: Rig):
    old = rig.chat(A)
    rig.ops._journal({"op": "intent", "id": "m1", "conv": A, "from": old, "to": "gone-project"})
    assert rig.ops.recover() == 1
    assert rig.ws_of(A) == old and (rig.at(old, A) / "work" / "a.txt").exists()


def test_removing_the_only_chat_of_a_folder_project_is_refused(rig: Rig):
    ws = rig.chat(A)
    f = rig.folder("Thing")
    rig.spaces.attach(ws, f, "always")
    with pytest.raises(WorkspaceError, match="only chat"):
        rig.ops.leave(A)
    assert rig.ws_of(A) == ws and rig.spaces.folders(ws)[0].access == "always"


def test_removing_a_chat_from_a_named_project_that_it_empties_is_allowed(rig: Rig):
    ws = rig.chat(A)
    rig.ops.promote(ws, "Mine")
    rig.ops.leave(A)
    assert [(r["name"], r["chats"]) for r in rig.ops.listing()] == [("Mine", 0)]


def test_delete_with_a_task_chat_folder_refuses_before_moving_any_chat(rig: Rig):
    ws = rig.chat(A)
    rig.ops.promote(ws, "Proj")
    rig.chat(B)
    rig.ops.move(B, ws)
    rig.store.put("conversations", [{"id": T, "name": "task", "workspaceId": ws, "lastModified": 1}])
    (rig.dirs.chat(T) / "work").mkdir(parents=True)
    with pytest.raises(WorkspaceError, match="nothing was deleted"):
        rig.ops.delete(ws)
    assert rig.ws_of(A) == ws and rig.ws_of(B) == ws  # the plain chats did not move


def test_delete_refuses_a_project_that_a_task_chat_still_points_at(rig: Rig):
    ws = rig.chat(A)
    rig.ops.promote(ws, "Proj")
    rig.store.put("conversations", [{"id": T, "name": "task", "workspaceId": ws, "lastModified": 1}])
    with pytest.raises(WorkspaceError, match="nothing was deleted"):
        rig.ops.delete(ws)
    assert rig.spaces.read(ws) is not None and rig.ws_of(T) == ws


def test_a_move_that_cannot_be_finished_at_start_does_not_stop_the_store(rig: Rig, monkeypatch):
    rig.chat(A)
    other = rig.chat(B)
    rig.ops.promote(other, "P")
    rig.ops._journal({"op": "intent", "id": "m1", "conv": A, "from": rig.ws_of(A), "to": other})

    def boom(self, conv, frm, to):
        raise OSError("disk")

    monkeypatch.setattr(WorkspaceOps, "_finish", boom)
    assert rig.ops.recover() == 0  # nothing finished, nothing raised, and the intent stays for the next start
    monkeypatch.undo()
    assert rig.ops.recover() == 1


def test_create_route_rejects_a_chat_id_that_is_not_text(rig: Rig):
    code, _ = workspace_routes.post(rig.ops, "create", b'{"name":"x","conv":123}')
    assert code == 400
    assert rig.ops.listing() == []


def test_removing_the_last_folder_drops_its_grant_before_rewriting_the_views(rig: Rig, monkeypatch):
    ws = rig.chat(A)
    f = rig.folder("Thing")
    rig.spaces.attach(ws, f, "always")
    grant = rig.dirs.workspace(ws) / "folders.json"
    assert grant.exists()

    def stop(self, record, folders):
        raise OSError("stopped")

    monkeypatch.setattr(type(rig.spaces), "write_records", stop)
    with pytest.raises(OSError):
        rig.ops.detach(ws, str(f))
    assert not grant.exists()  # the access is gone even though the stop came before the views were rewritten


def test_a_delete_run_again_after_a_stop_reuses_the_workspace_it_already_made(rig: Rig, monkeypatch):
    ws = rig.chat(A)
    rig.ops.promote(ws, "Proj")
    rig.chat(B)
    rig.ops.move(B, ws)
    real = WorkspaceOps.move
    made: list[str] = []

    def stop(self, conv, to):
        made.append(to)
        raise OSError("stopped between making the workspace and recording the move")

    monkeypatch.setattr(WorkspaceOps, "move", stop)
    with pytest.raises(OSError):
        rig.ops.delete(ws)
    monkeypatch.setattr(WorkspaceOps, "move", real)
    # the failed run tidied its empty workspace away, so make the stop the other kind: the workspace is still there
    leftover = rig.spaces.create_implicit(B, 1)
    before = set(rig.spaces.ids())
    moved: list[str] = []

    def spy(self, conv, to):
        moved.append(to)
        return real(self, conv, to)

    monkeypatch.setattr(WorkspaceOps, "move", spy)
    rig.ops.delete(ws)
    assert leftover in moved and len(set(rig.spaces.ids()) - before) == 1  # one new workspace (A's); B reused the leftover


def test_cwd_restored_when_new_project_move_is_rolled_back(tmp_path, monkeypatch):
    rig = Rig(tmp_path)
    old = rig.chat(A)
    folder = rig.home / "Proj"
    folder.mkdir()
    rig.spaces.attach(old, folder, "ask")
    doc = rig.store.get_many("conversations", [A])[0]
    assert doc is not None
    rig.store.put("conversations", [{**doc, "cwd": str(folder)}])
    real = WorkspaceOps._follow_runs
    calls: list[int] = []

    def flaky(self, *args):
        calls.append(1)
        if len(calls) == 1:
            raise OSError("after the conversation write")
        return real(self, *args)

    monkeypatch.setattr(WorkspaceOps, "_follow_runs", flaky)
    with pytest.raises(OSError):
        rig.ops.create("New", A)
    monkeypatch.undo()
    after = rig.store.get_many("conversations", [A])[0]
    assert after is not None
    assert after["workspaceId"] == old
    assert after.get("cwd") == str(folder)


def test_double_failure_then_write_is_not_stranded(tmp_path, monkeypatch):
    import os

    from chatstore import workspace_ops as wo

    rig = Rig(tmp_path)
    old = rig.chat(A)
    real_rename, real_put = os.rename, rig.store.put
    renames: list[int] = []

    def rename(a, b):
        renames.append(1)
        if len(renames) > 1:
            raise OSError("undo rename fails")
        return real_rename(a, b)

    def put(kind, docs):
        if kind == "conversations":
            raise OSError("conversation write fails")
        return real_put(kind, docs)

    monkeypatch.setattr(wo.os, "rename", rename)
    monkeypatch.setattr(rig.store, "put", put)
    with pytest.raises(OSError):
        rig.ops.create("New", A)
    monkeypatch.undo()
    (rig.dirs.work(A) / "new.txt").write_text("written after the failure")
    again = Rig(tmp_path)  # a restart
    again.ops.recover()
    ws = again.ws_of(A)
    assert ws != old
    assert (again.dirs.chat_in(ws, A) / "work" / "new.txt").read_text() == "written after the failure"
    assert (again.dirs.chat_in(ws, A) / "work" / "a.txt").exists()
    assert not (again.dirs.chat_in(old, A)).exists()
