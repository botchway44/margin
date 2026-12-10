"""W5 (docs/plans/workspaces.md): the notes of a project live in its workspace; `worknotes.py` is retired.

Snapshots land in `history/` (not `notes/history/`), at a compaction, for the chat's OWN project only; no code path writes a `NOTES.md`; a project's notes.md starts from the
template and the template costs the prompt nothing; the old per-folder NOTES.md is only ever read."""

from __future__ import annotations

import json
import urllib.request
from pathlib import Path

import pytest
from memeval import arm_w
from test_workspace_isolation import Served

from chatstore import workspace_notes
from chatstore.memory import load_memory_parts
from chatstore.workspaces import Workspaces


@pytest.fixture
def served(tmp_path: Path):
    s = Served(arm_w.make_world(tmp_path, 20261209))
    yield s
    s.server.shutdown()


def post(s: Served, path: str, body: dict) -> dict:
    token = s.get("/api/ui-token")["token"] if path.startswith("/api/pins") else ""
    req = urllib.request.Request(s.base + path, data=json.dumps(body).encode(), headers={"content-type": "application/json", "x-margin-ui": token})
    with urllib.request.urlopen(req) as response:
        return json.load(response)


def names(root: Path) -> list[str]:
    return sorted(str(p.relative_to(root)) for p in root.rglob("*") if p.is_file())


def test_a_compaction_snapshots_the_notes_of_that_chats_own_project_into_history(served: Served):
    w = served.world
    alpha, beta = w.dirs.workspace("alpha"), w.dirs.workspace("beta")
    post(served, "/api/episodes", {"convId": w.chats["alpha"], "index": 1, "messages": [], "summary": "s"})
    copies = list((alpha / "history").glob("notes-*-episode-01.md"))
    assert len(copies) == 1 and copies[0].read_text() == (alpha / "notes.md").read_text()
    assert not (alpha / "notes" / "history").exists()  # one name for the snapshots
    assert not (beta / "history").exists()  # another project is never touched
    post(served, "/api/episodes", {"convId": w.chats["alpha"], "index": 2, "messages": [], "summary": "s"})
    assert len(list((alpha / "history").glob("notes-*.md"))) == 1  # unchanged notes: no duplicate


def test_a_chat_with_no_project_snapshots_nothing_and_makes_no_folder(served: Served):
    w = served.world
    before = names(w.dirs.root / "workspaces")
    post(served, "/api/episodes", {"convId": "solo-chat", "index": 1, "messages": [], "summary": "s"})
    assert [n for n in names(w.dirs.root / "workspaces") if "history" in n] == [n for n in before if "history" in n]


def test_no_code_path_writes_a_notes_md_in_capitals(served: Served):
    w = served.world
    for conv in (*w.chats.values(), "solo-chat"):
        served.get(f"/api/memory?conv={conv}")
    post(served, "/api/episodes", {"convId": w.chats["alpha"], "index": 1, "messages": [], "summary": "s"})
    found = [p for p in w.dirs.root.rglob("*") if p.name == "NOTES.md" or p.name.startswith("NOTES-")]
    assert found == []


def test_a_new_project_gets_the_template_and_the_template_costs_the_prompt_nothing(tmp_path: Path):
    world = arm_w.make_world(tmp_path, 20261209)
    spaces = Workspaces(world.dirs, world.home)
    spaces.create("gamma", "Gamma", True, [])
    world.store.put("conversations", [{"id": "gamma-chat", "name": "g", "lastModified": 1, "workspaceId": "gamma"}])
    directory = world.dirs.workspace("gamma")
    assert not (directory / "notes.md").exists()
    assert workspace_notes.ensure(directory) == directory / "notes.md"
    assert (directory / "notes.md").read_text() == workspace_notes.TEMPLATE and (directory / "history").is_dir() and (directory / "notes").is_dir()
    assert all(p["file"] != "notes.md" or p["scope"] != "workspace" for p in load_memory_parts(world.dirs, "gamma-chat")[1])  # nothing written yet: not in the prompt
    (directory / "notes.md").write_text(workspace_notes.TEMPLATE + "\nGAMMA-FACT\n")
    assert "GAMMA-FACT" in load_memory_parts(world.dirs, "gamma-chat")[0]  # once the model writes in it, it is


def test_opening_a_chat_of_a_project_makes_its_template_and_never_over_a_file(served: Served):
    w = served.world
    (w.dirs.workspace("beta") / "notes.md").unlink()
    served.get(f"/api/memory?conv={w.chats['beta']}")
    assert (w.dirs.workspace("beta") / "notes.md").read_text() == workspace_notes.TEMPLATE
    written = w.dirs.workspace("alpha") / "notes.md"
    text = written.read_text()
    served.get(f"/api/memory?conv={w.chats['alpha']}")
    assert written.read_text() == text


def test_ensure_refuses_a_folder_that_is_not_a_workspace_and_a_linked_notes_file(tmp_path: Path):
    plain = tmp_path / "plain"
    plain.mkdir()
    assert workspace_notes.ensure(plain) is None and sorted(p.name for p in plain.iterdir()) == []
    ws = tmp_path / "ws"
    ws.mkdir()
    (ws / "workspace.json").write_text("{}")
    target = tmp_path / "elsewhere.md"
    target.write_text("not yours")
    (ws / "notes.md").symlink_to(target)
    assert workspace_notes.ensure(ws) is None and workspace_notes.snapshot(ws, "x") is None
    assert target.read_text() == "not yours"


def test_the_old_notes_of_a_folder_are_never_the_notes_of_a_workspace_attached_to_it(served: Served):
    w = served.world
    base = w.dirs.root / "workspaces"
    folder = w.home / "alpha-app"
    assert workspace_notes.legacy_block(base, folder) == "" and workspace_notes.legacy_allowed(base, folder) == []  # alpha's notes.md is not read as old notes
    assert w.facts["alpha"]["marker"] not in workspace_notes.legacy_block(base, folder)
