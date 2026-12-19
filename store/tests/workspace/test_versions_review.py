"""Fixes after the Opus review of PR #143 (memory 7d): each test here was RED first. Probes by the reviewer, made into real tests."""

from __future__ import annotations

import json
import os
import re
import shutil
import urllib.error
import urllib.request
from pathlib import Path

import pytest

from chatstore.versions import Versions
from wsguard_world import World, call
from test_files_page import get


@pytest.fixture
def world(tmp_path: Path):
    w = World(tmp_path)
    yield w
    w.close()


def guard(w: World, conv: str, path: str | Path, tool: str = "write_file", folder: Path | None = None) -> dict:
    args = {"path": str(path), "content": "x"}
    return call(w.base, "/api/folderguard/check", {"convId": conv, "tool": tool, "args": args, "folder": str(folder or (w.dirs.chat(conv) / "work"))})


# ---- S1: the disk ignores case, so the history's own names must too
def test_a_file_named_like_the_lock_in_any_case_does_not_lock_the_history_out(tmp_path: Path):
    root = tmp_path / "work"
    root.mkdir()
    (root / ".LOCK").write_text("one")
    (root / "report.md").write_text("precious")
    v = Versions(root)
    assert v.capture(".LOCK") is not None
    assert v.capture("report.md") is not None  # was: 'Is a directory', for ever
    assert v.read("report.md", 1, 100) == (b"precious", False)


def test_a_file_named_archive_in_another_case_does_not_mix_into_the_archive_listing(tmp_path: Path):
    root = tmp_path / "work"
    root.mkdir()
    v = Versions(root, keep=2)
    f = root / "d"
    for i in range(3):
        f.write_text(f"D{i}")
        v.capture("d")
    f.unlink()
    (root / "d").mkdir()
    for i in range(2):
        (root / "d" / "ARCHIVE").write_text(f"OTHER{i}")
        v.capture("d/ARCHIVE")
    assert [(s.number, s.archived) for s in v.listing("d")] == [(1, True), (2, False), (3, False)]
    assert v.read("d", 1, 100) == (b"D0", False)
    assert sorted(v.tracked()) == ["d", "d/ARCHIVE"]


# ---- S2: a crash between the link into archive/ and the removal from the folder must not stop archiving for ever
def test_archive_crash_between_link_and_unlink_is_repaired_by_the_next_keep(tmp_path: Path):
    root = tmp_path / "work"
    root.mkdir()
    f = root / "a.txt"
    for i in range(4):
        f.write_text(f"c{i}")
        Versions(root, keep=3).capture("a.txt")

    def die(step: str) -> None:
        if step == "archive-linked":
            raise KeyboardInterrupt

    f.write_text("c4")
    try:
        Versions(root, keep=3, fault=die).capture("a.txt")
    except KeyboardInterrupt:
        pass
    hist = root / ".versions" / "a.txt"
    for i in range(5, 12):
        f.write_text(f"c{i}")
        Versions(root, keep=3).capture("a.txt")
    live = sorted(n for n in os.listdir(hist) if re.fullmatch(r"v\d+", n))
    assert len(live) == 3, live
    everything = Versions(root, keep=3)
    assert [everything.read("a.txt", s.number, 10)[0] for s in everything.listing("a.txt")][:5] == [b"c0", b"c1", b"c2", b"c3", b"c4"]


def test_a_doubled_entry_is_repaired_without_losing_the_bytes(tmp_path: Path):
    root = tmp_path / "work"
    root.mkdir()
    f = root / "a.txt"
    v = Versions(root, keep=3)
    for i in range(4):
        f.write_text(f"c{i}")
        v.capture("a.txt")
    hist = root / ".versions" / "a.txt"
    oldest = sorted(n for n in os.listdir(hist) if re.fullmatch(r"v\d+", n))[0]
    os.link(hist / oldest, hist / "archive" / oldest)  # the state a crash leaves
    for i in range(4, 8):
        f.write_text(f"c{i}")
        v.capture("a.txt")
    assert len([n for n in os.listdir(hist) if re.fullmatch(r"v\d+", n)]) == 3
    assert v.read("a.txt", 1, 10) == (b"c0", False)


# ---- B2: an old chat's root files stay versioned when a work/ folder appears (and dotfiles too)
def old_chat(w: World, conv: str = "a3") -> Path:
    chat = w.dirs.chat(conv)
    shutil.rmtree(chat / "work", ignore_errors=True)
    chat.mkdir(parents=True, exist_ok=True)
    (chat / "CHAT.md").write_text("c")
    return chat


def test_an_old_chats_root_file_is_still_kept_after_work_appears(world: World):
    chat = old_chat(world)
    (chat / "report.md").write_text("ORIGINAL")
    assert guard(world, "a3", chat / "report.md", folder=chat)["verdict"] == "allow"
    (chat / "report.md").write_text("SECOND")
    (chat / "work").mkdir()
    (chat / "work" / "x.txt").write_text("y")
    assert guard(world, "a3", chat / "report.md", folder=chat)["verdict"] == "allow"
    assert Versions(chat).read("report.md", 2, 100) == (b"SECOND", False)  # was: allowed and never kept


def test_a_dotfile_at_an_old_chats_root_is_kept_too(world: World):
    chat = old_chat(world)
    (chat / ".env").write_text("SECRET_OLD")
    assert guard(world, "a3", chat / ".env", folder=chat)["verdict"] == "allow"
    assert Versions(chat).read(".env", 1, 100) == (b"SECRET_OLD", False)


def test_the_chats_own_names_are_still_not_versioned_at_the_root(world: World):
    chat = old_chat(world)
    (chat / "rules.md").write_text("r")
    (chat / "work").mkdir()
    guard(world, "a3", chat / "rules.md", folder=chat)
    assert not (chat / ".versions").exists()


def test_the_files_page_lists_the_root_files_and_the_work_files_together(world: World):
    chat = old_chat(world)
    (chat / "report.md").write_text("R1")
    guard(world, "a3", chat / "report.md", folder=chat)
    (chat / "report.md").write_text("R2")
    (chat / "work").mkdir()
    (chat / "work" / "new.txt").write_text("n")
    rows = {r["path"]: r for r in get(world, "files", conv="a3")[1]["files"]}
    assert set(rows) == {"report.md", "work/new.txt"} and rows["report.md"]["saved"] == 1
    assert get(world, "version", conv="a3", path="report.md", n="1")[1]["text"] == "R1"
    assert get(world, "version", conv="a3", path="work/new.txt", n="latest")[1]["text"] == "n"


# ---- B1 (store side): a handler that throws answers JSON, it does not drop the connection
def test_a_handler_that_throws_answers_a_json_error(world: World, monkeypatch: pytest.MonkeyPatch):
    import chatstore.server as server

    def boom(*_a: object, **_k: object) -> None:
        raise RuntimeError("disk exploded")

    monkeypatch.setattr(server, "keep_before_write", boom)
    work = world.dirs.chat("a1") / "work"
    work.mkdir(parents=True, exist_ok=True)
    request = urllib.request.Request(world.base + "/api/folderguard/check", data=json.dumps({"convId": "a1", "tool": "write_file", "args": {"path": str(work / "r.md"), "content": "x"}, "folder": str(work)}).encode(), headers={"content-type": "application/json"})
    with pytest.raises(urllib.error.HTTPError) as error:
        urllib.request.urlopen(request)
    assert error.value.code == 500 and "error" in json.load(error.value)


# ---- S3/S4: a path the guard cannot resolve is not asked about for a write: it is refused with words
def test_a_write_to_a_path_that_cannot_be_resolved_is_blocked_with_a_reason(world: World):
    work = world.dirs.chat("a1") / "work"
    work.mkdir(parents=True, exist_ok=True)
    (work / "r.md").write_text("OLD")
    answer = guard(world, "a1", "~nosuchuserzz/../r.md", folder=work)
    assert answer["verdict"] == "blocked" and answer["reason"]
    assert (work / "r.md").read_text() == "OLD"
    read = guard(world, "a1", "~nosuchuserzz/../r.md", tool="read_file", folder=work)
    assert read["verdict"] == "ask"  # a read of an unresolvable path is still the person's call


# ---- nits
@pytest.mark.parametrize("n", ["%C2%B2", "%D9%A1", "1.5", "-1", ""])
def test_the_version_route_takes_ascii_digits_only(world: World, n: str):
    work = world.dirs.chat("a1") / "work"
    work.mkdir(parents=True, exist_ok=True)
    (work / "r.md").write_text("A")
    guard(world, "a1", work / "r.md")
    url = world.base + f"/api/memory/version?conv=a1&path=r.md&n={n}"
    try:
        urllib.request.urlopen(url)
        raise AssertionError("accepted")
    except urllib.error.HTTPError as error:
        assert error.code in (400, 404)


@pytest.mark.parametrize("name", ["rules.md", "progress.md", "pins.jsonl", "CHAT.md", "episodes/node-01.md", "notebook/index.md"])
def test_the_files_page_only_reads_work_files_never_the_chats_own_notes(world: World, name: str):
    chat = world.dirs.chat("ab1")
    (chat / "data.csv").write_text("a")
    target = chat / name
    target.parent.mkdir(parents=True, exist_ok=True)
    target.write_text("PRIVATE-NOTE")
    for route, extra in (("version", {"n": "latest"}), ("file", {})):
        code, body = get(world, route, conv="ab1", path=name, **extra)
        assert code in (400, 404) and "PRIVATE-NOTE" not in json.dumps(body)


def test_the_history_reason_does_not_promise_a_read_the_guard_may_refuse(world: World):
    work = world.dirs.chat("a1") / "work"
    work.mkdir(parents=True, exist_ok=True)
    (work / "r.md").write_text("a")
    guard(world, "a1", work / "r.md")
    (work / "r.md").write_text("b")
    guard(world, "a1", work / "r.md")
    answer = guard(world, "a1", work / ".versions" / "r.md" / "v0001")
    assert answer["verdict"] == "blocked" and "can read" not in answer["reason"]


def test_chat_md_names_the_right_history_for_an_old_chat(world: World):
    from chatstore.memory import write_indexes

    chat = old_chat(world)
    (chat / "CHAT.md").unlink()
    (chat / "report.md").write_text("R")
    guard(world, "a3", chat / "report.md", folder=chat)
    write_indexes(world.dirs, "a3")
    text = (chat / "CHAT.md").read_text()
    assert "\n- .versions" in text or ".versions:" in text or "`.versions`" in text
    assert "work/.versions" not in text  # no work/ folder here: the history is <chat folder>/.versions/
