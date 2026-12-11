"""W3 (docs/plans/workspaces.md sections 5 and 6.7): what a request carries for a chat in one workspace. The request is checked as BYTES, with unique markers
planted in the other workspace's notes and chats and in another chat of the same workspace, through the store's own HTTP answer (`GET /api/memory?conv=`)
the way the page joins it."""

from __future__ import annotations

import json
import os
import threading
import urllib.error
import urllib.request
from collections.abc import Iterator
from pathlib import Path

import pytest
from memeval import arm_w

from chatstore.chatdirs import ChatDirs
from chatstore.memory import budget_chars, budget_split, load_memory_parts
from chatstore.prefs import Prefs
from chatstore.server import make_server
from chatstore.workspaces import Workspaces


class Served:
    def __init__(self, world: arm_w.WorldW) -> None:
        self.world = world
        data = world.dirs.root
        self.server = make_server(world.store, chat_dirs=world.dirs, notes_dir=data / "workspaces", prefs=Prefs(data / "prefs.json"), workspace_file=data / "workspace.json",
                                  data_root=data, home=world.home, tree_background=False, allowed_origins={"http://app.local"})
        threading.Thread(target=self.server.serve_forever, daemon=True).start()
        self.base = f"http://127.0.0.1:{self.server.server_port}"

    def get(self, path: str) -> dict:
        with urllib.request.urlopen(self.base + path) as response:
            return json.load(response)

    def token(self) -> str:
        """The page token, asked for the way the app's page asks."""
        req = urllib.request.Request(self.base + "/api/ui-token", headers={"Origin": "http://app.local", "Sec-Fetch-Site": "same-origin"})
        with urllib.request.urlopen(req) as response:
            return json.load(response)["token"]

    def request_for(self, conv: str) -> str:
        """The notes text and the folder text of `conv`, joined as the page joins them: the part of the request that comes from the store."""
        body = self.get(f"/api/memory?conv={conv}")
        return "\n\n".join(part for part in (body["text"], body["folderText"]) if part)


@pytest.fixture
def served(tmp_path: Path) -> Iterator[Served]:
    s = Served(arm_w.make_world(tmp_path, 20261209))
    yield s
    s.server.shutdown()


def markers(world: arm_w.WorldW, project: str) -> list[str]:
    m = world.facts[project]["marker"]
    return [m, world.facts[project]["city"], world.facts[project]["budget"]]


def test_a_chat_in_alpha_carries_alpha_and_nothing_of_beta(served: Served):
    w = served.world
    request = served.request_for(w.chats["alpha"])
    for needle in (w.facts["alpha"]["marker"] + "-rules", w.facts["alpha"]["marker"] + "-progress", w.facts["alpha"]["marker"] + "-notes", w.facts["alpha"]["marker"] + "-folder",
                   w.facts["alpha"]["marker"] + "-asked", w.facts["alpha"]["marker"] + "-readme", w.facts["alpha"]["city"], w.facts["alpha"]["budget"], "Call me Kofi"):
        assert needle in request, needle  # the right things ARE there (a loader that loads nothing would pass the next check)
    for needle in markers(w, "beta"):
        assert needle not in request, f"beta's {needle!r} reached alpha's request"
    assert request.encode().count(w.facts["beta"]["marker"].encode()) == 0
    assert arm_w.leak_bytes(request, w, "beta") == 0


def test_the_same_holds_the_other_way_round(served: Served):
    w = served.world
    request = served.request_for(w.chats["beta"])
    assert w.facts["beta"]["marker"] + "-notes" in request
    for needle in markers(w, "alpha"):
        assert needle not in request


def test_another_chat_in_the_same_workspace_is_never_in_the_request(served: Served):
    w = served.world
    request = served.request_for(w.chats["alpha"])
    assert w.facts["alpha"]["marker"] + "-other" not in request  # the neighbour's progress.md
    assert w.facts["alpha"]["marker"] + "-notebook-other" not in request
    assert w.other_chat["alpha"] not in request


def test_a_chat_with_no_project_carries_neither_project(served: Served):
    w = served.world
    request = served.request_for("solo-chat")
    for project in arm_w.PROJECTS:
        assert w.facts[project]["marker"] not in request and w.facts[project]["city"] not in request
    assert request.count("Call me Kofi") == 1  # me/ is the one thing every workspace shares


def test_the_legacy_arm_does_leak(served: Served):
    """The positive control: the simulated app-wide folder notes put beta's facts in alpha's request, and the byte check sees it."""
    w = served.world
    assert arm_w.leak_bytes(arm_w.request_text(w, w.chats["alpha"], legacy=True), w, "beta") > 0


def test_an_ask_folder_is_named_but_not_described(served: Served):
    w = served.world
    docs = w.home / "docs"
    docs.mkdir()
    (docs / "README.md").write_text("SECRET-README-OF-AN-ASK-FOLDER")
    Workspaces(w.dirs, w.home).attach("alpha", docs, "ask")
    request = served.request_for(w.chats["alpha"])
    assert str(docs.resolve()) in request  # the model knows it exists
    assert "SECRET-README-OF-AN-ASK-FOLDER" not in request  # describing a folder is reading it: attaching gives no access by itself


def test_a_link_to_another_workspaces_notes_reads_as_nothing(served: Served):
    w = served.world
    notes = w.dirs.workspace("alpha") / "notes.md"
    notes.unlink()
    os.symlink(w.dirs.workspace("beta") / "notes.md", notes)  # what a shell could do (C-166)
    chat_notes = w.dirs.chat(w.chats["alpha"]) / "notes.md"
    os.symlink(w.dirs.chat(w.chats["beta"]) / "progress.md", chat_notes)
    request = served.request_for(w.chats["alpha"])
    assert w.facts["beta"]["marker"] not in request
    assert w.facts["alpha"]["marker"] + "-notes" not in request  # the replaced file is gone, and nothing of the link's target came instead


def test_a_linked_notes_folder_pointing_into_another_workspace_reads_as_nothing(served: Served):
    import shutil

    w = served.world
    shutil.rmtree(w.dirs.workspace("alpha") / "notes")
    os.symlink(w.dirs.workspace("beta") / "notes", w.dirs.workspace("alpha") / "notes")  # the folder note `notes/<label>.md` would now be beta's
    (w.dirs.workspace("beta") / "notes" / "alpha-app.md").write_text(f"BETA-AS-ALPHA {w.facts['beta']['marker']}")  # the label alpha's folder has
    request = served.request_for(w.chats["alpha"])
    assert w.facts["beta"]["marker"] not in request


def test_a_hand_edited_folder_label_cannot_point_out_of_the_notes_folder(served: Served):
    w = served.world
    folders = w.dirs.workspace("alpha") / "folders.json"
    record = json.loads(folders.read_text())
    items = record if isinstance(record, list) else record["folders"]
    items.append({"path": str(w.home / "alpha-app"), "label": "../../beta/notes", "added": 1, "access": "ask"})
    folders.write_text(json.dumps(record))
    request = served.request_for(w.chats["alpha"])
    assert w.facts["beta"]["marker"] not in request


def test_a_folder_that_is_the_data_folder_is_never_described(served: Served):
    w = served.world
    folders = w.dirs.workspace("alpha") / "folders.json"
    record = json.loads(folders.read_text())
    items = record if isinstance(record, list) else record["folders"]
    items.append({"path": str(w.dirs.root), "label": "data", "added": 1, "access": "always"})
    folders.write_text(json.dumps(record))
    body = served.get(f"/api/memory?conv={w.chats['alpha']}")
    assert all(f["path"] != str(w.dirs.root) for f in body["folders"])
    assert str(w.dirs.workspace("beta")) not in body["folderText"] + body["text"]


def test_an_implicit_workspace_ignores_notes_files_in_its_folder(served: Served):
    w = served.world
    ws = w.dirs.workspace_of("solo-chat")
    assert ws is not None
    (w.dirs.workspace(ws) / "rules.md").write_text("PLANTED-IN-AN-IMPLICIT-WORKSPACE")
    assert "PLANTED-IN-AN-IMPLICIT-WORKSPACE" not in served.request_for("solo-chat")


def test_the_page_is_told_which_workspace_and_folders(served: Served):
    w = served.world
    body = served.get(f"/api/memory?conv={w.chats['alpha']}")
    assert body["workspaceId"] == "alpha" and body["project"] is True
    assert [f["path"] for f in body["folders"]] == [str((w.home / "alpha-app").resolve())]
    assert body["folders"][0]["guides"] == ["README.md"]
    assert w.facts["beta"]["marker"] not in json.dumps(body)
    solo = served.get("/api/memory?conv=solo-chat")
    assert solo["project"] is False and solo["folders"] == [] and solo["folderText"] == ""


def test_the_app_wide_folder_route_is_gone(served: Served):
    with pytest.raises(urllib.error.HTTPError) as gone:
        served.get("/api/workspace")
    assert gone.value.code in (400, 404)  # "not a table" (the route falls through to the table routes): either way no description of any folder is served
    remembered = served.get("/api/workspace/remembered")
    assert set(remembered) == {"path", "recent", "saved", "status"}  # names only: no description, no notes


def test_defaults_serve_the_limits(served: Served):
    limits = served.get("/api/defaults")["limits"]
    assert limits["notesSplit"]["project"] == {"me": 0.25, "workspace": 0.25, "chat": 0.5}
    assert limits["notesSplit"]["implicit"]["workspace"] == 0 and limits["folderDescriptionMaxChars"] == 9000


# ---- the split ----------------------------------------------------------------------------------------------------


def test_the_budget_split_at_32k():
    total = 32768 * 0.12 * 3.5
    assert budget_split(32768, False) == (budget_chars(32768)[0], 0, budget_chars(32768)[1])
    assert budget_split(32768, True) == (int(total * 0.25), int(total * 0.25), int(total * 0.5))
    me, ws, chat = budget_split(32768, True)
    assert (me, ws, chat) == (3440, 3440, 6881)  # the plan's "3,400 / 3,400 / 6,900"
    assert budget_chars(32768) == (4587, 9175)  # the plan's "4,600 / 9,200", unchanged


def _project_world(tmp_path: Path, me: int, ws: int, chat: int, project: bool = True) -> tuple[ChatDirs, str]:
    w = arm_w.make_world(tmp_path, 7)
    conv = w.chats["alpha"] if project else "solo-chat"
    (w.dirs.me / "rules.md").write_text("M" * me)
    (w.dirs.me / "progress.md").unlink(missing_ok=True)
    if project:
        (w.dirs.workspace("alpha") / "rules.md").write_text("W" * ws)
        for name in ("progress.md", "notes.md"):
            (w.dirs.workspace("alpha") / name).unlink()
        for extra in (w.dirs.workspace("alpha") / "notes").glob("*.md"):
            extra.unlink()
    (w.dirs.chat(conv)).mkdir(parents=True, exist_ok=True)
    (w.dirs.chat(conv) / "rules.md").write_text("C" * chat)
    (w.dirs.chat(conv) / "progress.md").unlink(missing_ok=True)
    return w.dirs, conv


def test_a_file_over_its_share_is_cut_at_exactly_its_share(tmp_path: Path):
    me_cap, ws_cap, chat_cap = budget_split(32768, True)
    dirs, conv = _project_world(tmp_path, me_cap * 3, ws_cap * 3, chat_cap * 3)
    text, parts = load_memory_parts(dirs, conv, 32768)
    by = {(p["scope"], p["file"]): p for p in parts}
    for scope, cap, letter in (("me", me_cap, "M"), ("workspace", ws_cap, "W"), ("chat", chat_cap, "C")):
        piece = by[(scope, "rules.md")]
        covered = text[int(str(piece["start"])) : int(str(piece["end"]))]
        assert piece["cut"] is True and piece["budgetChars"] == cap
        assert covered.split("\n\n", 2)[2].split("\n[")[0] == letter * cap, scope  # exactly `cap` characters of the file, then the "tidy it now" line
        assert "Tidy it now" in covered


def test_a_share_that_is_not_used_passes_to_the_chat(tmp_path: Path):
    me_cap, ws_cap, chat_cap = budget_split(32768, True)
    dirs, conv = _project_world(tmp_path, 10, 20, chat_cap + me_cap - 10 + ws_cap - 20)  # exactly what the chat may use once me/ and the workspace gave back
    text, parts = load_memory_parts(dirs, conv, 32768)
    chat = next(p for p in parts if p["scope"] == "chat")
    assert chat["cut"] is False and chat["budgetChars"] == chat_cap + (me_cap - 10) + (ws_cap - 20)
    dirs2, conv2 = _project_world(tmp_path / "b", 10, 20, chat_cap + me_cap - 10 + ws_cap - 20 + 1)
    assert next(p for p in load_memory_parts(dirs2, conv2, 32768)[1] if p["scope"] == "chat")["cut"] is True  # one character more is cut


def test_an_implicit_chat_never_gets_a_workspace_share(tmp_path: Path):
    me_cap, _, chat_cap = budget_split(32768, False)
    dirs, conv = _project_world(tmp_path, 10, 0, chat_cap + 1, project=False)  # me/ is nearly empty, and still the chat is cut at its own two thirds
    _, parts = load_memory_parts(dirs, conv, 32768)
    chat = next(p for p in parts if p["scope"] == "chat")
    assert chat["cut"] is True and chat["budgetChars"] == chat_cap
    assert {p["scope"] for p in parts} == {"frame", "me", "chat"} and me_cap == 4587


# ---- a run opened as a chat -----------------------------------------------------------------------------------------


def test_a_run_chat_reads_its_projects_rules_and_progress_and_me_and_nothing_else(tmp_path: Path):
    w = arm_w.make_world(tmp_path, 3)
    job = w.dirs.chat(w.chats["alpha"]) / "jobs" / "j-aaaaaaaa"
    job.mkdir(parents=True)
    (job / "rules.md").write_text("JOB-RULES")
    text, parts = load_memory_parts(w.dirs, "sched-j-aaaaaaaa-r1")
    labels = [f"{p['scope']}/{p['file']}" for p in parts if p["scope"] != "frame"]
    assert "me/rules.md" in labels and "workspace/rules.md" in labels and "workspace/progress.md" in labels and "job/rules.md" in labels
    assert "workspace/notes.md" not in labels and not any(label.startswith("workspace/notes/") for label in labels)
    assert w.facts["alpha"]["marker"] + "-rules" in text and w.facts["alpha"]["marker"] + "-notes" not in text
    assert w.facts["beta"]["marker"] not in text and w.facts["alpha"]["marker"] + "-other" not in text


def test_a_run_chat_of_a_job_with_no_project_reads_me_only(tmp_path: Path):
    w = arm_w.make_world(tmp_path, 3)
    job = w.dirs.me / "jobs" / "j-bbbbbbbb"
    job.mkdir(parents=True)
    (job / "rules.md").write_text("JOB-RULES")
    text, parts = load_memory_parts(w.dirs, "sched-j-bbbbbbbb-r1")
    assert {p["scope"] for p in parts} == {"frame", "me", "job"}
    for project in arm_w.PROJECTS:
        assert w.facts[project]["marker"] not in text


# ---- search_chats ---------------------------------------------------------------------------------------------------


def _chat_with_message(w: arm_w.WorldW, conv: str, text: str) -> None:
    w.store.put("messages", [{"id": f"m-{conv}", "convId": conv, "timestamp": 5, "role": "user", "type": "text", "content": text, "parent": None}])


def test_search_chats_from_alpha_finds_nothing_of_beta(served: Served):
    w = served.world
    _chat_with_message(w, w.chats["alpha"], "the quokka plan for alpha")
    _chat_with_message(w, w.other_chat["alpha"], "another quokka note in alpha")
    _chat_with_message(w, w.chats["beta"], "the quokka plan for beta")
    _chat_with_message(w, "solo-chat", "my quokka diary")

    def ids(path: str) -> set[str]:
        return {item["convId"] for item in served.get(path)["items"]}

    for group in ("chat", "message"):
        from_alpha = ids(f"/api/search/messages?q=quokka&group={group}&scope={w.chats['alpha']}")
        assert from_alpha == {w.chats["alpha"], w.other_chat["alpha"]}, group  # its own workspace's chats, and not a single one of beta's
        assert ids(f"/api/search/messages?q=quokka&group={group}&scope={w.chats['beta']}") == {w.chats["beta"]}
        assert ids(f"/api/search/messages?q=quokka&group={group}&scope=solo-chat") == {"solo-chat"}
    assert ids(f"/api/search/messages?q=quokka&group=chat&scope={w.chats['alpha']}&conv={w.chats['beta']}") == set()  # naming a chat of beta does not widen it
    assert ids("/api/search/messages?q=quokka&group=chat&scope=no-such-chat") == set()  # a chat the store does not know finds nothing
    assert ids("/api/search/messages?q=quokka&group=chat") == {w.chats["alpha"], w.other_chat["alpha"], w.chats["beta"], "solo-chat"}  # the person's own search is not narrowed
