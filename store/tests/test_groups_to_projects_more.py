"""More on groups_to_projects.py: the folder name, the bad shapes, the limits and the refusals. Throwaway folders only."""

from __future__ import annotations

import json
from pathlib import Path

import pytest

from chatstore import sourcelog
from chatstore.chatdirs import ChatDirs
from chatstore.db import Store
from chatstore.groups_to_projects import convert, project_id_for
from chatstore.workspace_ops import WorkspaceOps
from chatstore.workspaces import ConversationRules, Workspaces

A, B = "a" * 8 + "-0000-4000-8000-000000000000", "b" * 8 + "-0000-4000-8000-000000000000"


@pytest.fixture
def world(tmp_path: Path) -> tuple[Store, WorkspaceOps, ChatDirs, Workspaces]:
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


def test_project_id_is_stable_and_ends_with_a_short_mark_of_the_id() -> None:
    assert project_id_for({"name": "Research"}, "g1") == project_id_for({"name": "Research"}, "g1")
    assert project_id_for({"name": "Research"}, "g1") == "research-g" + __import__("hashlib").sha1(b"g1").hexdigest()[:6]
    assert project_id_for({"name": "Research"}, "g1") != project_id_for({"name": "Research"}, "g2")


def test_a_nameless_or_punctuation_only_group_still_gets_a_group_project() -> None:
    assert project_id_for({}, "g1").startswith("group-g")
    assert project_id_for({"name": "   "}, "g1").startswith("group-g")
    assert project_id_for({"name": "!!!", "other": 1}, "g1") == "project-g" + __import__("hashlib").sha1(b"g1").hexdigest()[:6]  # no letters left: slugify's fallback


def test_a_long_name_is_cut_to_thirty_and_a_trailing_dash_is_dropped() -> None:
    assert project_id_for({"name": "a" * 40}, "g1") == "a" * 30 + "-g" + __import__("hashlib").sha1(b"g1").hexdigest()[:6]
    assert project_id_for({"name": "a" * 29 + "!"}, "g1") == "a" * 29 + "-g" + __import__("hashlib").sha1(b"g1").hexdigest()[:6]


def test_nothing_at_all_is_done_when_there_are_no_groups(world) -> None:
    store, ops, dirs, spaces = world
    chat(store, dirs, A)
    assert convert(store, ops) == 0
    assert ops.listing() == [] and store.all("groups") == []


def test_a_group_without_a_string_id_is_left_alone(world) -> None:
    store, ops, dirs, spaces = world
    # the store itself refuses a document without a string id, so the bad group is written straight into the table
    with store._db:  # noqa: SLF001 - the only way to store a shape the store refuses to write
        store._db.execute(  # noqa: SLF001
            "INSERT INTO docs (tbl, id, data) VALUES ('groups', '7', ?)",
            (json.dumps({"id": 7, "name": "Bad", "updatedAt": 1}),),
        )
    chat(store, dirs, A, groupId=7)
    assert convert(store, ops) == 0
    assert [g["id"] for g in store.all("groups")] == [7]
    assert "groupId" in store.get_many("conversations", [A])[0]


def test_a_group_with_no_chats_is_removed_without_making_a_project(world) -> None:
    store, ops, dirs, spaces = world
    store.put("groups", [{"id": "g1", "name": "Empty", "updatedAt": 1}])
    chat(store, dirs, A)
    assert convert(store, ops) == 1
    assert store.all("groups") == [] and ops.listing() == []
    assert "groupId" not in store.get_many("conversations", [A])[0]


def test_a_group_whose_project_cannot_be_made_keeps_its_group(world) -> None:
    store, ops, dirs, spaces = world
    store.put("groups", [{"id": "g1", "name": "Research", "updatedAt": 1}])
    chat(store, dirs, A, groupId="g1")
    pid = project_id_for({"name": "Research"}, "g1")
    spaces.create(pid, "Research", True)  # the id is taken by something that is not a project
    (dirs.workspace(pid) / "workspace.json").unlink()
    assert convert(store, ops) == 0
    assert [g["id"] for g in store.all("groups")] == ["g1"]
    assert "groupId" in store.get_many("conversations", [A])[0]


def test_a_chat_that_is_not_a_plain_chat_is_never_moved_but_loses_its_group(world) -> None:
    store, ops, dirs, spaces = world
    store.put("groups", [{"id": "g1", "name": "Runs", "updatedAt": 1}])
    # a task chat: the rules only place a chat that is new, so this one keeps the workspaceId and groupId it is given
    # (the workspace must exist: the rules refuse a workspaceId that is not there)
    spaces.create("w1", "W", False)
    store.put("conversations", [{"id": "task-1", "name": "t", "lastModified": 1, "workspaceId": "w1", "groupId": "g1"}])
    # the task is not a plain chat, so it is never moved; the group is still dropped once the group is done with
    assert convert(store, ops) == 1
    assert store.all("groups") == []
    assert "groupId" not in store.get_many("conversations", ["task-1"])[0]


def test_a_chat_already_in_a_project_is_not_moved_but_loses_its_group(world) -> None:
    store, ops, dirs, spaces = world
    chat(store, dirs, A, groupId="g1")
    chat(store, dirs, B)
    ws = store.get_many("conversations", [A])[0]["workspaceId"]
    ops.promote(ws, "Thesis")
    store.put("groups", [{"id": "g1", "name": "Old", "updatedAt": 1}])
    assert convert(store, ops) == 1
    assert store.get_many("conversations", [A])[0]["workspaceId"] == ws
    assert "groupId" not in store.get_many("conversations", [A])[0]
    assert [r["name"] for r in ops.listing()] == ["Thesis"]


def test_a_group_with_a_missing_updatedAt_makes_a_project_with_no_created(world) -> None:
    store, ops, dirs, spaces = world
    chat(store, dirs, A, groupId="g1")
    store.put("groups", [{"id": "g1", "name": "Old"}])
    assert convert(store, ops) == 1
    assert ops.listing()[0]["created"] is None
    assert store.all("groups") == []