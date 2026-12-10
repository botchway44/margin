"""Workspaces W4c (Q2): sidebar groups become projects when the store starts. Throwaway folders only."""

from pathlib import Path

import pytest

from chatstore.chatdirs import ChatDirs
from chatstore.db import Store
from chatstore.groups_to_projects import convert, project_id_for
from chatstore.workspace_ops import WorkspaceOps
from chatstore.workspaces import ConversationRules, Workspaces

A, B, C, D = (f"{x * 8}-0000-4000-8000-000000000000" for x in "abcd")


@pytest.fixture
def world(tmp_path: Path):
    dirs = ChatDirs.at(tmp_path / "data")
    spaces = Workspaces(dirs, tmp_path)
    store = Store(str(tmp_path / "chats.db"))
    rules = ConversationRules(store, spaces)
    store.bind_rules(rules)
    dirs.bind_workspaces(rules.workspace_of)
    return store, WorkspaceOps(store, spaces, rules, dirs), dirs, spaces


def chat(store: Store, dirs: ChatDirs, conv: str, **more: object) -> None:
    store.put("conversations", [{"id": conv, "name": conv[:4], "lastModified": 1_700_000_000_000, **more}])
    (dirs.chat(conv) / "work").mkdir(parents=True, exist_ok=True)
    (dirs.chat(conv) / "work" / "f.txt").write_text(conv)


def test_each_group_with_chats_becomes_a_project_and_goes(world):
    store, ops, dirs, spaces = world
    store.put("groups", [{"id": "g1", "name": "Research", "updatedAt": 1}, {"id": "g2", "name": "Cooking", "updatedAt": 2}, {"id": "g3", "name": "Empty", "updatedAt": 3}])
    chat(store, dirs, A, groupId="g1")
    chat(store, dirs, B, groupId="g1", pinned=True)
    chat(store, dirs, C, groupId="g2")
    chat(store, dirs, D)
    assert convert(store, ops) == 3
    rows = {r["name"]: r for r in ops.listing()}
    assert set(rows) == {"Research", "Cooking"} and rows["Research"]["chats"] == 2 and rows["Cooking"]["chats"] == 1
    assert store.all("groups") == []
    for conv in (A, B, C):
        doc = store.get_many("conversations", [conv])[0]
        assert "groupId" not in doc and (dirs.chat(conv) / "work" / "f.txt").read_text() == conv
    assert store.get_many("conversations", [B])[0]["pinned"] is True  # the chat keeps its other fields
    assert store.get_many("conversations", [D])[0]["workspaceId"] not in {r["id"] for r in rows.values()}
    assert convert(store, ops) == 0  # again: nothing left to do


def test_a_chat_not_placed_yet_keeps_its_group_until_it_is(world):
    store, ops, dirs, spaces = world
    store.put("groups", [{"id": "g1", "name": "Old", "updatedAt": 1}])
    store._db.execute("INSERT OR REPLACE INTO docs (tbl, id, data) VALUES ('conversations', ?, ?)", (A, '{"id": "%s", "name": "x", "groupId": "g1", "lastModified": 1}' % A))
    assert convert(store, ops) == 0
    assert [g["id"] for g in store.all("groups")] == ["g1"]


def test_a_stop_in_the_middle_is_finished_next_time_in_the_same_project(world, monkeypatch):
    store, ops, dirs, spaces = world
    store.put("groups", [{"id": "g1", "name": "Research", "updatedAt": 1}])
    chat(store, dirs, A, groupId="g1")
    chat(store, dirs, B, groupId="g1")
    real = WorkspaceOps.move
    calls = {"n": 0}

    def stop_on_second(self, conv, to):
        calls["n"] += 1
        if calls["n"] == 2:
            raise OSError("power")
        return real(self, conv, to)

    monkeypatch.setattr(WorkspaceOps, "move", stop_on_second)
    assert convert(store, ops) == 0  # one chat could not move: its group stays, its mark stays
    assert [g["id"] for g in store.all("groups")] == ["g1"]
    assert any("groupId" in d for d in store.get_many("conversations", [A, B]))
    monkeypatch.setattr(WorkspaceOps, "move", real)
    assert convert(store, ops) == 1
    rows = ops.listing()
    assert [(r["name"], r["chats"]) for r in rows] == [("Research", 2)]  # ONE project, both chats: the rerun did not make a second one
    assert store.all("groups") == []


def test_a_stop_between_making_the_project_and_the_next_step_does_not_duplicate_it(world):
    store, ops, dirs, spaces = world
    store.put("groups", [{"id": "g1", "name": "Research", "updatedAt": 1}])
    chat(store, dirs, A, groupId="g1")
    spaces.create(project_id_for({"name": "Research"}, "g1"), "Research", True)  # the project was made, then the store stopped
    assert convert(store, ops) == 1
    assert [(r["name"], r["chats"]) for r in ops.listing()] == [("Research", 1)]


def test_a_chat_with_a_folder_keeps_its_folder_and_its_working_folder(world, tmp_path):
    store, ops, dirs, spaces = world
    folder = tmp_path / "CS329Z"
    folder.mkdir()
    chat(store, dirs, A, groupId="g1")
    ws = store.get_many("conversations", [A])[0]["workspaceId"]
    spaces.attach(ws, folder, "always")
    store.put("conversations", [{**store.get_many("conversations", [A])[0], "cwd": str(folder.resolve())}])
    store.put("groups", [{"id": "g1", "name": "Uni", "updatedAt": 1}])
    assert convert(store, ops) == 1
    doc = store.get_many("conversations", [A])[0]
    assert doc["workspaceId"] == ws and doc["cwd"] == str(folder.resolve()) and "groupId" not in doc
    assert [r["name"] for r in ops.listing()] == ["CS329Z"]  # no second, empty project holding the grant


def test_a_chat_already_in_a_named_project_stays_there(world):
    store, ops, dirs, spaces = world
    chat(store, dirs, A, groupId="g1")
    chat(store, dirs, B)
    ws = store.get_many("conversations", [A])[0]["workspaceId"]
    ops.promote(ws, "Thesis")
    store.put("groups", [{"id": "g1", "name": "Old group", "updatedAt": 1}])
    assert convert(store, ops) == 1
    assert store.get_many("conversations", [A])[0]["workspaceId"] == ws
    assert [r["name"] for r in ops.listing()] == ["Thesis"]  # and no empty "Old group" project


def test_a_made_project_takes_the_groups_time_as_its_created(world):
    store, ops, dirs, spaces = world
    chat(store, dirs, A, groupId="g1")
    store.put("groups", [{"id": "g1", "name": "Old", "updatedAt": 1_600_000_000_000}])
    convert(store, ops)
    assert ops.listing()[0]["created"] == 1_600_000_000
