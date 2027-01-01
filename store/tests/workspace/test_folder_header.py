"""C-503 S1: the one list that opens a chat's folder text ("Folders of this chat"): order, header, project line, other chats' titles, same-named folders, caps,
the CLI's `start=` and the app (which sends none). Throwaway folders only; never ~/.margin, never a running store."""

import json
import threading
import urllib.request
from itertools import pairwise
from pathlib import Path

import pytest
from workspace_ops_rig import A, B, Rig

from chatstore.folder_header import TITLE_CHARS, TITLES_SHOWN
from chatstore.limits import FOLDER_DESCRIBED_MAX, FOLDER_DESCRIPTION_MAX_CHARS
from chatstore.memory_folders import chat_folders, describe_folders, folders_for_chat
from chatstore.server import make_server

OUTSIDE = "Do not touch anything outside these folders unless the user asks."


@pytest.fixture
def rig(tmp_path: Path) -> Rig:
    return Rig(tmp_path)


def put(folder: Path, **files: str) -> Path:
    for name, text in files.items():
        (folder / name.replace("_", ".")).write_text(text)
    return folder


def harbor_project(rig: Rig) -> tuple[str, Path, Path, Path]:
    """A project "Harbor" holding chat A, with tide-api attached at `always` and old-harbor at `ask`; harbor-tracker is the chat's own folder."""
    ws = rig.chat(A, "Status of the ferry log")
    rig.ops.promote(ws, "Harbor")
    harbor, tide, old = (put(rig.folder(n), README_md=f"# {n}") for n in ("harbor-tracker", "tide-api", "old-harbor"))
    rig.spaces.attach(ws, tide, "always")
    rig.spaces.attach(ws, old, "ask")
    return ws, harbor, tide, old


def text_of(rig: Rig, conv: str, cwd: Path | None, start: Path | None = None) -> tuple[str, list[dict]]:
    return folders_for_chat(rig.dirs, rig.ops, conv, str(cwd) if cwd else None, rig.home, str(start) if start else None)


def test_the_list_comes_first_working_then_open_then_ask_first(rig: Rig):
    _, harbor, tide, old = harbor_project(rig)
    text, entries = text_of(rig, A, harbor)
    assert text.startswith("## Folders of this chat\n")
    lines = text.split("\n")
    assert lines[2] == 'This chat is in the project "Harbor".'
    work = [i for i, line in enumerate(lines) if line.startswith("Working folder")]
    also = [i for i, line in enumerate(lines) if line.startswith("Also open to you")]
    ask = [i for i, line in enumerate(lines) if line.startswith("Attached, ask first")]
    assert work and also and ask and work[0] < also[0] < ask[0]
    assert str(harbor.resolve()) in lines[work[0]] and f"tide-api: {tide.resolve()}" in lines[also[0]] and f"old-harbor: {old.resolve()}" in lines[ask[0]]
    assert "Margin asks the person" in lines[ask[0]]
    assert [e["folder"] for e in entries] == ["harbor-tracker", "tide-api", "old-harbor"]
    headings = [line for line in lines if line.startswith("## Folder: ")]
    assert headings == ["## Folder: harbor-tracker (working)", "## Folder: tide-api (open)", "## Folder: old-harbor (ask first)"]


def test_the_outside_line_is_said_once_in_the_header_and_not_per_folder(rig: Rig):
    _, harbor, _, _ = harbor_project(rig)
    text, _ = text_of(rig, A, harbor)
    assert text.count(OUTSIDE) == 1 and "outside this folder" not in text
    assert text.index(OUTSIDE) < text.index("## Folder: harbor-tracker")


def test_the_ask_folder_stays_path_only(rig: Rig):
    _, harbor, _, old = harbor_project(rig)
    put(old, SECRET_md="OLD-HARBOR-CONTENT")
    text, _ = text_of(rig, A, harbor)
    section = text[text.index("## Folder: old-harbor") :]
    assert "OLD-HARBOR-CONTENT" not in text and "# old-harbor" not in section and str(old.resolve()) in section


def test_entries_cover_the_text_after_the_header(rig: Rig):
    _, harbor, _, _ = harbor_project(rig)
    text, entries = text_of(rig, A, harbor)
    head = text.index("## Folder: ")
    assert entries[0]["start"] == head and entries[-1]["end"] == len(text)
    for before, after in pairwise(entries):
        assert after["start"] == before["end"] + 2


def test_other_chats_are_named_by_title_only_and_never_this_one(rig: Rig):
    ws, harbor, _, _ = harbor_project(rig)
    rig.chat(B, "Tide table work", lastMessage="SECRET MESSAGE TEXT")
    rig.ops.move(B, ws)
    text, _ = text_of(rig, A, harbor)
    assert 'Other chats in this project (find what was said in them with search_chats): "Tide table work".' in text
    assert "Status of the ferry log" not in text and "SECRET MESSAGE TEXT" not in text


def test_the_titles_are_capped_cut_and_cleaned(rig: Rig):
    ws, harbor, _, _ = harbor_project(rig)
    ids = []
    for n in range(TITLES_SHOWN + 5):
        conv = f"{n:08d}-1111-4111-8111-111111111111"
        rig.chat(conv, f"chat {n}")
        rig.ops.move(conv, ws)
        ids.append(conv)
    rig.store.put("conversations", [{"id": ids[0], "name": 'Line one\nline "two" ' + "x" * 200, "lastModified": 1_900_000_000_000, "workspaceId": ws}])
    text, _ = text_of(rig, A, harbor)
    line = next(line for line in text.split("\n") if line.startswith("Other chats"))
    assert line.count('"') == 2 * TITLES_SHOWN and "and 5 more" in line  # 20 shown, the rest counted
    assert "\n" not in line.split(": ", 1)[1] and 'Line one line \'two\' ' in line
    longest = max(len(t) for t in line.split('"')[1::2])
    assert longest <= TITLE_CHARS and "…" in line
    assert line.split('"')[1].startswith("Line one")  # the most recent first


def test_a_project_with_no_other_chat_still_points_at_search_chats(rig: Rig):
    _, harbor, _, _ = harbor_project(rig)
    text, _ = text_of(rig, A, harbor)
    assert "It has no other chats yet. search_chats finds what was said in this project's chats." in text


def test_a_chat_that_is_in_no_project_has_no_project_lines(rig: Rig):
    rig.chat(A, "Just a chat")
    harbor = put(rig.folder("harbor-tracker"), README_md="# harbor")
    text, entries = text_of(rig, A, harbor)
    assert "This chat is in the project" not in text and "Other chats" not in text and "search_chats" not in text
    assert text.startswith("## Folders of this chat\n\nWorking folder (read and change files): ")
    assert "same name" not in text and OUTSIDE in text and [e["folder"] for e in entries] == ["harbor-tracker"]


def test_a_chat_with_no_folder_has_no_text(rig: Rig):
    rig.chat(A, "Just a chat")
    assert text_of(rig, A, None) == ("", [])


def test_same_named_folders_get_different_labels_and_the_same_name_line(rig: Rig):
    ws = rig.chat(A, "First")
    rig.ops.promote(ws, "Docs")
    one = put(rig.folder("a-docs"), README_md="# one")
    two = rig.home / "b" / "docs"
    two.mkdir(parents=True)
    three = rig.home / "c" / "docs"
    three.mkdir(parents=True)
    put(two, README_md="# two")
    put(three, README_md="# three")
    rig.spaces.attach(ws, two, "always")
    rig.spaces.attach(ws, three, "always")
    text, entries = text_of(rig, A, one)
    assert len({e["folder"] for e in entries}) == 3 and len({e["path"] for e in entries}) == 3
    assert "Files with the same name (README.md, NOTES.md) can exist in several folders: always say which folder a file is from." in text
    assert len({line for line in text.split("\n") if line.startswith("## Folder: ")}) == 3


def test_one_folder_gets_no_same_name_line(rig: Rig):
    rig.chat(A, "Just a chat")
    text, _ = text_of(rig, A, put(rig.folder("solo"), README_md="# solo"))
    assert "same name" not in text


def test_the_caps_still_hold_with_the_header(rig: Rig):
    ws = rig.chat(A, "First")
    rig.ops.promote(ws, "Many")
    for n in range(FOLDER_DESCRIBED_MAX + 3):
        rig.spaces.attach(ws, put(rig.folder(f"f{n:02d}"), README_md="x" * 3000, AGENTS_md="y" * 3000), "always")
    text, entries = text_of(rig, A, None)
    assert len(entries) == FOLDER_DESCRIBED_MAX and "[3 more attached folders are not listed here]" in text
    assert len(text) <= FOLDER_DESCRIPTION_MAX_CHARS
    assert all(f"f{n:02d}" in text for n in range(FOLDER_DESCRIBED_MAX))  # every folder is at least named


def test_the_clis_start_folder_is_the_working_folder_even_when_the_chat_has_none(rig: Rig):
    _, harbor, _, _ = harbor_project(rig)
    text, entries = text_of(rig, A, None, harbor)
    assert [e["folder"] for e in entries] == ["harbor-tracker", "tide-api", "old-harbor"]
    assert f"Working folder (read and change files): {harbor.resolve()}" in text
    assert "the person is asked in the terminal before you use it" in text and "Margin asks the person" not in text


def test_a_start_folder_that_is_attached_is_listed_once_and_marked_working(rig: Rig):
    _, _, tide, old = harbor_project(rig)
    text, entries = text_of(rig, A, None, tide)
    assert [e["folder"] for e in entries] == ["tide-api", "old-harbor"]
    assert f"Working folder (read and change files): {tide.resolve()}" in text and "## Folder: tide-api (working)" in text
    text, entries = text_of(rig, A, None, old)  # started inside an ask-first folder: the person ran margin there, so it is open
    assert entries[0]["folder"] == "old-harbor" and entries[0]["access"] == "always" and "## Folder: old-harbor (working)" in text


def test_a_start_folder_that_is_not_usable_is_left_out(rig: Rig):
    _, _, _, _ = harbor_project(rig)
    for bad in (Path("/"), rig.home, rig.dirs.root, rig.dirs.root / "chats", rig.tmp / "gone"):
        text, entries = text_of(rig, A, None, bad)
        assert [e["folder"] for e in entries] == ["tide-api", "old-harbor"] and "Working folder" not in text and "here" not in text.split("## Folder: ")[0]
    assert str(rig.dirs.root) not in text


def test_the_app_sends_no_start_and_gets_a_valid_header(rig: Rig):
    _, harbor, _, _ = harbor_project(rig)
    text, entries = text_of(rig, A, harbor)  # the chat's own outside folder is the working one
    assert text.startswith("## Folders of this chat") and "Margin asks the person before the file tools use it" in text
    assert entries[0]["folder"] == "harbor-tracker"
    text, entries = text_of(rig, A, None)  # no outside folder: the first open attached folder is the working one
    assert entries[0]["folder"] == "tide-api" and "## Folder: tide-api (working)" in text


def test_a_chat_folder_attached_at_ask_stays_ask_first_for_the_app(rig: Rig):
    _, _, _, old = harbor_project(rig)
    text, entries = text_of(rig, A, old)
    assert next(e for e in entries if e["folder"] == "old-harbor")["access"] == "ask" and "## Folder: old-harbor (ask first)" in text


def test_chat_folders_keeps_its_paths_for_the_roots(rig: Rig):
    _, harbor, tide, old = harbor_project(rig)
    found = chat_folders(rig.dirs, A, str(harbor), rig.home)
    assert {f.path for f in found} == {harbor.resolve(), tide.resolve(), old.resolve()} and sum(f.working for f in found) == 1
    assert describe_folders([], project=None) == ("", [])


def test_memory_over_http_serves_the_list_and_takes_start(rig: Rig):
    _, _, tide, _ = harbor_project(rig)
    server = make_server(rig.store, chat_dirs=rig.dirs, home=rig.home, tree_background=False)
    threading.Thread(target=server.serve_forever, daemon=True).start()
    try:
        base = f"http://127.0.0.1:{server.server_port}/api/memory?conv={A}"
        with urllib.request.urlopen(base) as r:
            app = json.load(r)
        with urllib.request.urlopen(f"{base}&start={tide}") as r:
            cli = json.load(r)
    finally:
        server.shutdown()
    assert app["folderText"].startswith("## Folders of this chat") and 'project "Harbor"' in app["folderText"]
    assert [f["folder"] for f in app["folders"]] == ["tide-api", "old-harbor"] and "Margin asks the person" in app["folderText"]
    assert f"Working folder (read and change files): {tide.resolve()}" in cli["folderText"] and "asked in the terminal" in cli["folderText"]


def test_memory_serves_the_folders_as_data_for_a_client_with_its_own_tools(rig: Rig):
    _, harbor, tide, old = harbor_project(rig)
    server = make_server(rig.store, chat_dirs=rig.dirs, home=rig.home, tree_background=False)
    threading.Thread(target=server.serve_forever, daemon=True).start()
    try:
        with urllib.request.urlopen(f"http://127.0.0.1:{server.server_port}/api/memory?conv={A}&start={harbor}") as r:
            cli = json.load(r)
    finally:
        server.shutdown()
    assert [(f["path"], f["access"], f["working"]) for f in cli["folderList"]] == [(str(harbor.resolve()), "always", True), (str(tide.resolve()), "always", False), (str(old.resolve()), "ask", False)]
