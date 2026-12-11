"""Review fixes of PR #141 (W3): a linked guide file, chats with no workspace yet, a damaged notes file, long labels and the caps."""

from __future__ import annotations

import json
import os
import threading
import urllib.request
from pathlib import Path

from memeval import arm_w
from test_workspace_isolation import Served

from chatstore.memory_folders import ChatFolder, describe_folders
from chatstore.workspace import describe_parts
from chatstore.workspaces import Workspaces
from chatstore.workspace_notes import legacy_block
from chatstore.workspaces_plan import legacy_folder_dir


def served(tmp_path: Path) -> Served:
    s = Served(arm_w.make_world(tmp_path, 20261209))
    return s


def test_b1_a_guide_file_linked_into_the_data_folder_reads_as_nothing(tmp_path: Path):
    s = served(tmp_path)
    try:
        w = s.world
        readme = w.home / "alpha-app" / "README.md"
        readme.unlink()
        os.symlink(w.dirs.workspace("beta") / "notes.md", readme)
        (w.home / "alpha-app" / "AGENTS.md").write_text("AGENTS-REAL")
        os.symlink(w.home / "alpha-app" / "AGENTS.md", w.home / "alpha-app" / "CLAUDE.md")  # the common case: one guide linked to another, inside the folder
        request = s.request_for(w.chats["alpha"])
        assert w.facts["beta"]["marker"] not in request
        assert request.count("AGENTS-REAL") == 2  # the in-folder link is still read
        text = describe_parts(w.home / "alpha-app", None, private=w.dirs.root)[0]
        assert w.facts["beta"]["marker"] not in text
    finally:
        s.server.shutdown()


def _unplaced(tmp_path: Path, cwd: bool) -> tuple[Served, Path]:
    s = served(tmp_path)
    folder = s.world.home / "oldproj"
    folder.mkdir()
    (folder / "README.md").write_text("OLD-PROJECT-README")
    s.world.store._db.execute("DELETE FROM docs WHERE id='old-chat'")  # noqa: SLF001 - a chat stored before workspaces has no workspaceId; the rules would give a new one
    s.world.store._db.execute("INSERT INTO docs (tbl, id, data) VALUES ('conversations', 'old-chat', ?)", (json.dumps({"id": "old-chat", "name": "o", "lastModified": 1, **({"cwd": str(folder)} if cwd else {})}),))  # noqa: SLF001
    s.world.store._db.commit()  # noqa: SLF001
    return s, folder


def test_b2_a_chat_with_no_workspace_gets_its_own_cwd_folder_and_notes_exactly_as_before(tmp_path: Path):
    s, folder = _unplaced(tmp_path, cwd=True)
    try:
        base = s.world.dirs.root / "workspaces"
        old = legacy_folder_dir(base, folder)
        old.mkdir(parents=True)
        (old / "NOTES.md").write_text("OLD-NOTES-TEXT")
        expected = describe_parts(folder, base)[0]  # what main built for that folder
        body = s.get("/api/memory?conv=old-chat")
        assert body["folderText"] == expected and "OLD-PROJECT-README" in expected and "OLD-NOTES-TEXT" in expected and "read-only" in expected
        assert [f["path"] for f in body["folders"]] == [str(folder.resolve())]
        assert legacy_block(base, folder) in body["folderText"]
        assert (old / "NOTES.md").read_text() == "OLD-NOTES-TEXT" and sorted(p.name for p in old.iterdir()) == ["NOTES.md"]  # read, never written
        for project in arm_w.PROJECTS:
            assert s.world.facts[project]["marker"] not in body["folderText"] + body["text"]
    finally:
        s.server.shutdown()


def test_b2_no_cwd_means_no_folder_and_a_chat_with_a_workspace_never_uses_the_fallback(tmp_path: Path):
    s, _ = _unplaced(tmp_path, cwd=False)
    try:
        assert s.get("/api/memory?conv=old-chat")["folderText"] == ""
        w = s.world
        body = s.get(f"/api/memory?conv={w.chats['alpha']}")
        assert "Old working notes" not in body["folderText"]  # the old NOTES.md block is the fallback's alone
    finally:
        s.server.shutdown()


def test_b2_the_guard_allows_a_chats_own_old_notes_and_not_the_app_wide_folders(tmp_path: Path):
    s, folder = _unplaced(tmp_path, cwd=True)
    try:
        other = s.world.home / "otherapp"
        other.mkdir()
        base = s.world.dirs.root / "workspaces"
        s.get("/api/memory?conv=old-chat")
        req = urllib.request.Request(s.base + "/api/workspace", data=json.dumps({"path": str(other)}).encode(), headers={"content-type": "application/json", "x-margin-ui": s.token()})
        urllib.request.urlopen(req).read()  # the app-wide opened folder is some other folder
        allowed = s.get("/api/memory?conv=old-chat")["allowed"]
        assert not any("otherapp" in p for p in allowed)
        old = legacy_folder_dir(base, folder)
        old.mkdir(parents=True)
        allowed = s.get("/api/memory?conv=old-chat")["allowed"]
        assert not any(str(legacy_folder_dir(base, other)) == p for p in allowed)
        assert any(str(old) == p for p in allowed)
    finally:
        s.server.shutdown()


def test_s4_a_notes_file_that_is_not_text_does_not_break_the_route(tmp_path: Path):
    s = served(tmp_path)
    try:
        w = s.world
        (w.dirs.me / "progress.md").write_bytes(b"\xff\xfe")
        (w.dirs.chat(w.chats["alpha"]) / "progress.md").write_bytes(b"\xff\xfe notes")
        (w.dirs.workspace("alpha") / "progress.md").write_bytes(b"\xff\xfe")
        assert "me/progress.md" in s.get(f"/api/memory?conv={w.chats['alpha']}")["files"]
    finally:
        s.server.shutdown()


def test_nit_a_long_folder_label_still_loads_its_note(tmp_path: Path):
    s = served(tmp_path)
    try:
        w = s.world
        spaces = Workspaces(w.dirs, w.home)
        for parent in ("p1", "p2"):  # the same 60-character name twice: the second label is 62 characters ("...-2")
            (w.home / parent / ("x" * 60)).mkdir(parents=True)
            spaces.attach("alpha", w.home / parent / ("x" * 60), "ask")
        label = spaces.folders("alpha")[-1].label
        (w.dirs.workspace("alpha") / "notes" / f"{label}.md").write_text("LONG-LABEL-NOTE")
        assert "LONG-LABEL-NOTE" in s.request_for(w.chats["alpha"])
    finally:
        s.server.shutdown()


def test_nit_the_folder_cap_holds_including_the_cut_line_and_a_count_limit(tmp_path: Path):
    w = arm_w.make_world(tmp_path, 1)
    big = w.home / "big"
    big.mkdir()
    (big / "README.md").write_text("R" * 20000)
    text, _ = describe_folders([ChatFolder(big, "big", "always", True)], 3000)
    assert len(text) <= 3000
    many = []
    for i in range(30):
        d = w.home / f"f{i}"
        d.mkdir()
        many.append(ChatFolder(d, f"f{i}", "ask", True))
    text, parts = describe_folders(many)
    assert len(text) <= 9000 and len(parts) <= 12 and "more attached folders" in text
