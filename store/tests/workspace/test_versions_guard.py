"""Versioning at the folder guard (memory v2 slice 7d): the store keeps the old content just before it lets a write to a work file through, and
refuses the write when the old content could not be kept. Over the store's HTTP API with the wiring the app uses (wsguard_world.py)."""

from __future__ import annotations

import os
from pathlib import Path

import pytest

from chatstore.versions import Versions
from wsguard_world import World, call


@pytest.fixture
def world(tmp_path: Path):
    w = World(tmp_path)
    yield w
    w.close()


def write_through_guard(w: World, conv: str, path: Path, text: str, tool: str = "write_file", call_id: str = "") -> dict:
    """What the page does: ask the store, and only when it says allow let the tool write."""
    args = {"path": str(path), "content": text}
    answer = call(w.base, "/api/folderguard/check", {"convId": conv, "tool": tool, "args": args, "folder": str(w.dirs.chat(conv) / "work"), "toolCallId": call_id})
    if answer["verdict"] == "allow":
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text(text, encoding="utf-8")
    return answer


def test_three_writes_through_the_guard_keep_the_older_two(world: World):
    target = world.dirs.chat("a1") / "work" / "report.md"
    for n in (1, 2, 3):
        assert write_through_guard(world, "a1", target, f"draft {n}", call_id=f"c{n}")["verdict"] == "allow"
    v = Versions(target.parent)
    assert target.read_text() == "draft 3"
    assert [(s.number, v.read("report.md", s.number, 100)[0], s.tool_call) for s in v.listing("report.md")] == [(1, b"draft 1", "c2"), (2, b"draft 2", "c3")]


def test_edit_file_is_kept_too_and_a_read_is_not(world: World):
    target = world.dirs.chat("a1") / "work" / "e.txt"
    write_through_guard(world, "a1", target, "one")
    write_through_guard(world, "a1", target, "two", tool="edit_file")
    call(world.base, "/api/folderguard/check", {"convId": "a1", "tool": "read_file", "args": {"path": str(target)}, "folder": str(target.parent)})
    assert [s.number for s in Versions(target.parent).listing("e.txt")] == [1]


def test_the_model_can_open_version_one_but_never_write_it(world: World):
    target = world.dirs.chat("a1") / "work" / "report.md"
    write_through_guard(world, "a1", target, "first")
    write_through_guard(world, "a1", target, "second")
    old = target.parent / ".versions" / "report.md" / "v0001"
    assert old.read_text() == "first"
    assert call(world.base, "/api/folderguard/check", {"convId": "a1", "tool": "read_file", "args": {"path": str(old)}, "folder": str(target.parent)})["verdict"] == "allow"
    answer = write_through_guard(world, "a1", old, "tampered")
    assert answer["verdict"] == "blocked" and old.read_text() == "first"


def test_when_the_old_content_cannot_be_kept_the_write_is_refused_with_a_reason(world: World, tmp_path: Path):
    work = world.dirs.chat("a1") / "work"
    target = work / "report.md"
    write_through_guard(world, "a1", target, "precious")
    outside = tmp_path / "elsewhere"
    outside.mkdir()
    (work / ".versions").symlink_to(outside)  # something put a link where the history lives
    answer = write_through_guard(world, "a1", target, "overwrite")
    assert answer["verdict"] == "blocked" and answer["reason"] and "link" in answer["reason"].lower()
    assert target.read_text() == "precious" and list(outside.iterdir()) == []


def test_a_file_too_large_to_keep_is_not_replaced(world: World, monkeypatch: pytest.MonkeyPatch):
    from chatstore import limits

    monkeypatch.setattr(limits, "VERSION_MAX_BYTES", 10)
    target = world.dirs.chat("a1") / "work" / "big.txt"
    target.parent.mkdir(parents=True, exist_ok=True)
    target.write_text("x" * 50)
    answer = write_through_guard(world, "a1", target, "small")
    assert answer["verdict"] == "blocked" and "too large" in answer["reason"] and target.read_text() == "x" * 50


def test_an_old_chat_keeps_versions_of_a_file_at_its_root_and_moves_nothing(world: World):
    root = world.dirs.chat("ab1")  # holds rules.md and no work/ folder: an old chat that works in its own folder
    old = root / "data.csv"
    old.write_text("before the update")
    inode = os.stat(old).st_ino
    answer = call(world.base, "/api/folderguard/check", {"convId": "ab1", "tool": "write_file", "args": {"path": str(old), "content": "x"}, "folder": str(root)})
    assert answer["verdict"] == "allow"
    assert os.stat(old).st_ino == inode and old.read_text() == "before the update"
    assert Versions(root).read("data.csv", 1, 100) == (b"before the update", False)


@pytest.mark.parametrize("where", ["rules.md", "progress.md", "notes.md", "CHAT.md"])
def test_the_chats_own_note_files_are_not_work_files(world: World, where: str):
    root = world.dirs.chat("ab1")
    (root / where).write_text("note")
    call(world.base, "/api/folderguard/check", {"convId": "ab1", "tool": "write_file", "args": {"path": str(root / where), "content": "x"}, "folder": str(root)})
    assert not (root / ".versions").exists()


def test_nothing_outside_the_work_folders_is_versioned(world: World):
    proj = Path(world.paths["proj"]) / "src" / "a.txt"
    me = world.data / "me" / "rules.md"
    for path in (proj, me):
        call(world.base, "/api/folderguard/check", {"convId": "a1", "tool": "write_file", "args": {"path": str(path), "content": "x"}, "folder": world.paths["proj"]})
    assert not (proj.parent / ".versions").exists() and not (me.parent / ".versions").exists()
    shell = call(world.base, "/api/folderguard/check", {"convId": "a1", "tool": "exec_shell_command", "args": {"command": f"echo hi > {world.dirs.chat('a1') / 'work' / 'x.txt'}"}, "folder": str(world.dirs.chat("a1") / "work")})
    assert shell["verdict"] in ("allow", "ask", "blocked") and not (world.dirs.chat("a1") / "work" / ".versions").exists()


def test_a_chat_in_another_workspace_cannot_make_versions_in_this_chats_folder(world: World):
    target = world.dirs.chat("a1") / "work" / "report.md"
    target.parent.mkdir(parents=True, exist_ok=True)
    target.write_text("mine")
    answer = call(world.base, "/api/folderguard/check", {"convId": "b1", "tool": "write_file", "args": {"path": str(target), "content": "x"}, "folder": str(world.dirs.chat("b1") / "work")})
    assert answer["verdict"] != "allow" and not (target.parent / ".versions").exists()


def test_a_refused_write_into_the_history_says_why_in_plain_words(world: World):
    target = world.dirs.chat("a1") / "work" / "report.md"
    write_through_guard(world, "a1", target, "a")
    write_through_guard(world, "a1", target, "b")
    answer = write_through_guard(world, "a1", target.parent / ".versions" / "report.md" / "v0001", "x")
    assert answer["verdict"] == "blocked" and "earlier versions" in answer["reason"]
