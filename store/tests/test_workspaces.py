"""Workspaces slice W1 (docs/plans/workspaces.md sections 4.2, 4.3, 6.3, 6.8): the records, the paths, and what the store does when a
conversation is made. Throwaway folders only; never ~/.margin, never a running store."""

import json
import os
import re
from pathlib import Path

import pytest

from chatstore.chatdirs import ChatDirs
from chatstore.db import Store
from chatstore.workspaces import Workspaces, WorkspaceError, implicit_slug, slugify, ConversationRules

CHAT = "9ad6d2a6-bd74-4b52-bbcd-ec6f75685f5f"
OTHER = "f8ce0687-fbc1-4908-b2ae-d4c05213ddb5"


def rig(tmp_path: Path) -> tuple[Store, ChatDirs, Workspaces]:
    dirs = ChatDirs.at(tmp_path)
    spaces = Workspaces(dirs)
    store = Store(str(tmp_path / "chats.db"))
    rules = ConversationRules(store, spaces)
    store.bind_rules(rules)
    dirs.bind_workspaces(rules.workspace_of)
    return store, dirs, spaces


# ---- names (section 4.2) ------------------------------------------------------------------------------------

def test_implicit_name_is_c_and_the_first_eight_hex_of_the_chat_id():
    assert implicit_slug(CHAT) == "c-9ad6d2a6"
    assert re.fullmatch(r"c-[0-9a-f]{8}", implicit_slug("not-a-uuid-at-all"))  # an id that is not hex still gets a stable, safe name
    assert implicit_slug("not-a-uuid-at-all") == implicit_slug("not-a-uuid-at-all")


@pytest.mark.parametrize("name,slug", [("CS329Z", "cs329z"), ("Llama UI Lab!", "llama-ui-lab"), ("  --Spanish  class--  ", "spanish-class"), ("日本語", "project"), ("a" * 80, "a" * 40)])
def test_a_project_slug_is_lower_case_and_short(name: str, slug: str):
    assert slugify(name) == slug


def test_reserved_names_are_never_a_slug(tmp_path: Path):
    spaces = Workspaces(ChatDirs.at(tmp_path))
    for name in ("me", "index", "cache", "trash"):
        assert slugify(name) not in ("me", "index", "cache", "trash")
        with pytest.raises(WorkspaceError):
            spaces.create(name, name, project=True)
    for bad in ("../x", "A b", "", "x" * 41, "a/b"):
        with pytest.raises(WorkspaceError):
            spaces.create(bad, "n", project=True)


def test_a_clash_adds_a_number(tmp_path: Path):
    spaces = Workspaces(ChatDirs.at(tmp_path))
    assert spaces.create_project("Spanish") == "spanish"
    assert spaces.create_project("Spanish") == "spanish-2"
    assert spaces.create_project("Spanish") == "spanish-3"


# ---- records ---------------------------------------------------------------------------------------------------------

def test_a_project_has_its_files_written_whole(tmp_path: Path):
    spaces = Workspaces(ChatDirs.at(tmp_path))
    folder = tmp_path / "outside" / "CS329Z"
    folder.mkdir(parents=True)
    ws = spaces.create_project("CS329Z", folders=[folder])
    root = tmp_path / "workspaces" / ws
    assert sorted(p.name for p in root.iterdir()) == ["WORKSPACE.md", "folders.json", "workspace.json"]
    assert not list(root.rglob("*.tmp"))
    assert spaces.read(ws).project is True and spaces.read(ws).name == "CS329Z"
    assert [f.path for f in spaces.folders(ws)] == [str(folder)] and spaces.folders(ws)[0].label == "CS329Z"
    assert spaces.find_by_folder(folder) == ws and spaces.find_by_folder(tmp_path / "nowhere") is None
    assert "made by Margin" in (root / "WORKSPACE.md").read_text()  # the marker: a view, rebuilt by code


def test_a_second_folder_with_the_same_name_gets_a_number_in_one_workspace(tmp_path: Path):
    spaces = Workspaces(ChatDirs.at(tmp_path))
    a, b = tmp_path / "a" / "src", tmp_path / "b" / "src"
    a.mkdir(parents=True), b.mkdir(parents=True)
    ws = spaces.create_project("Two", folders=[a, b])
    assert [f.label for f in spaces.folders(ws)] == ["src", "src-2"]


def test_a_workspace_id_is_checked_before_it_becomes_a_path(tmp_path: Path):
    dirs = ChatDirs.at(tmp_path)
    for bad in ("../etc", "a/b", "", ".", "..", "C-1", "x" * 41):
        with pytest.raises(ValueError):
            dirs.workspace(bad)
    assert dirs.workspace("cs329z") == tmp_path / "workspaces" / "cs329z"
    assert dirs.chat_in("cs329z", CHAT) == tmp_path / "workspaces" / "cs329z" / "chats" / CHAT


# ---- the conversation-create path (section 6.3, 6.8) -------------------------------------------------------------------

def test_a_conversation_made_with_no_workspace_gets_an_implicit_one(tmp_path: Path):
    store, dirs, spaces = rig(tmp_path)
    store.add("conversations", [{"id": CHAT, "name": "Hello", "lastModified": 5}])
    doc = store.get_many("conversations", [CHAT])[0]
    assert doc is not None and doc["workspaceId"] == "c-9ad6d2a6"
    assert spaces.read("c-9ad6d2a6") is not None and spaces.read("c-9ad6d2a6").project is False
    assert dirs.chat(CHAT) == tmp_path / "workspaces" / "c-9ad6d2a6" / "chats" / CHAT
    # the same through put (every other way a conversation is made goes through put)
    store.put("conversations", [{"id": OTHER, "name": "Two", "lastModified": 6}])
    other = store.get_many("conversations", [OTHER])[0]
    assert other is not None and other["workspaceId"] == "c-f8ce0687"


def test_two_chats_whose_ids_start_alike_get_two_workspaces(tmp_path: Path):
    store, _, _ = rig(tmp_path)
    store.add("conversations", [{"id": "9ad6d2a6-0000", "lastModified": 1}, {"id": "9ad6d2a6-1111", "lastModified": 2}])
    ids = {d["workspaceId"] for d in store.all("conversations")}
    assert ids == {"c-9ad6d2a6", "c-9ad6d2a6-2"}


def test_a_workspace_that_does_not_exist_is_refused(tmp_path: Path):
    store, _, _ = rig(tmp_path)
    with pytest.raises(ValueError, match="workspace"):
        store.add("conversations", [{"id": CHAT, "workspaceId": "nowhere", "lastModified": 1}])
    assert store.get_many("conversations", [CHAT]) == [None]
    with pytest.raises(ValueError):
        store.put("conversations", [{"id": CHAT, "workspaceId": "../../etc", "lastModified": 1}])


def test_a_chat_can_be_made_in_an_existing_project(tmp_path: Path):
    store, dirs, spaces = rig(tmp_path)
    ws = spaces.create_project("Spanish")
    store.add("conversations", [{"id": CHAT, "workspaceId": ws, "lastModified": 1}])
    assert dirs.chat(CHAT) == tmp_path / "workspaces" / "spanish" / "chats" / CHAT


def test_the_stored_workspace_wins_over_what_a_client_sends_back(tmp_path: Path):
    """The page saves the whole conversation again after every change, and it may not know the field: that must not lose or change it."""
    store, _, spaces = rig(tmp_path)
    other = spaces.create_project("Other")
    store.add("conversations", [{"id": CHAT, "name": "a", "lastModified": 1}])
    kept = store.get_many("conversations", [CHAT])[0]["workspaceId"]
    store.put("conversations", [{"id": CHAT, "name": "renamed", "lastModified": 2}])  # no field
    store.put("conversations", [{"id": CHAT, "name": "renamed again", "lastModified": 3, "workspaceId": other}])  # a move is not done by saving
    final = store.get_many("conversations", [CHAT])[0]
    assert final["workspaceId"] == kept and final["name"] == "renamed again"


def test_a_chat_from_before_workspaces_is_left_for_the_migration(tmp_path: Path):
    store, dirs, _ = rig(tmp_path)
    plain = Store(str(tmp_path / "chats.db"))  # written by an older store: no policy bound
    plain.put("conversations", [{"id": CHAT, "name": "old", "lastModified": 1}])
    plain.close()
    store.put("conversations", [{"id": CHAT, "name": "old, renamed", "lastModified": 2}])
    assert "workspaceId" not in store.get_many("conversations", [CHAT])[0]  # the migration decides where it goes (it may belong to a project)
    assert dirs.chat(CHAT) == tmp_path / "chats" / CHAT  # and its files are still found where they are


def test_a_cwd_inside_the_data_folder_is_never_stored(tmp_path: Path):
    store, _, _ = rig(tmp_path)
    alias = tmp_path.parent / (tmp_path.name + "-old-name")
    os.symlink(tmp_path, alias)
    outside = tmp_path.parent / (tmp_path.name + "-outside")
    outside.mkdir()
    for index, cwd in enumerate([str(tmp_path / "chats" / CHAT / "work"), f"{alias}/chats/{CHAT}", str(tmp_path / "me"), str(tmp_path)]):
        store.put("conversations", [{"id": f"c{index}", "cwd": cwd, "lastModified": 1}])
        assert "cwd" not in store.get_many("conversations", [f"c{index}"])[0], cwd  # empty means the chat's own work/ folder
    store.put("conversations", [{"id": "keep", "cwd": str(outside), "lastModified": 1}])
    assert store.get_many("conversations", ["keep"])[0]["cwd"] == str(outside)
    store.put("conversations", [{"id": "lookalike", "cwd": str(tmp_path) + "-copy", "lastModified": 1}])  # a sibling folder with the same prefix is outside
    assert store.get_many("conversations", ["lookalike"])[0]["cwd"] == str(tmp_path) + "-copy"


def test_run_chats_and_task_chats_are_placed_by_their_job(tmp_path: Path):
    store, dirs, _ = rig(tmp_path)
    store.add("conversations", [{"id": CHAT, "lastModified": 1}])
    parents = {"j-11111111": CHAT, "j-22222222": None}
    store.bind_rules(ConversationRules(store, Workspaces(dirs), parent_of=lambda job: parents.get(job)))
    store.add("conversations", [{"id": "sched-j-11111111-100", "lastModified": 2}, {"id": "sched-j-22222222-200", "lastModified": 3}, {"id": "sched-j-33333333-300", "lastModified": 4}])
    got = {d["id"]: d["workspaceId"] for d in store.all("conversations")}
    assert got["sched-j-11111111-100"] == got[CHAT] == "c-9ad6d2a6"
    assert got["sched-j-22222222-200"] == "me" and got["sched-j-33333333-300"] == "me"


def test_the_workspace_field_is_indexed(tmp_path: Path):
    store, _, spaces = rig(tmp_path)
    ws = spaces.create_project("Spanish")
    store.add("conversations", [{"id": CHAT, "workspaceId": ws, "lastModified": 1}, {"id": OTHER, "lastModified": 2}])
    assert [d["id"] for d in store.query("conversations", "workspaceId", "eq", ws)] == [CHAT]


# ---- the resolver -------------------------------------------------------------------------------------------------------------

def test_the_resolver_finds_a_chat_where_it_is(tmp_path: Path):
    dirs = ChatDirs.at(tmp_path)
    where: dict[str, str] = {}
    dirs.bind_workspaces(where.get)
    legacy = tmp_path / "chats" / CHAT
    legacy.mkdir(parents=True)
    assert dirs.chat(CHAT) == legacy  # no workspace known: the old place
    where[CHAT] = "c-9ad6d2a6"
    assert dirs.chat(CHAT) == legacy  # a workspace is known but the files are still at the old place: nothing is moved under a chat in use
    new = tmp_path / "workspaces" / "c-9ad6d2a6" / "chats" / CHAT
    new.mkdir(parents=True)
    assert dirs.chat(CHAT) == new  # once the new folder exists it wins
    legacy.rmdir()
    os.symlink(os.path.relpath(new, legacy.parent), legacy)  # the link the migration leaves
    assert dirs.chat(CHAT) == new and dirs.job("j-11111111", CHAT) == new / "jobs" / "j-11111111"
    (new / "jobs").mkdir()
    assert new / "jobs" in dirs.job_roots()


def test_every_place_is_named_once(tmp_path: Path):
    dirs = ChatDirs.at(tmp_path)
    assert dirs.cache == tmp_path / "cache" and dirs.trash == tmp_path / "trash" and dirs.logs == tmp_path / "logs"
    assert dirs.schedule == tmp_path / "schedule" and dirs.migrations == tmp_path / "migrations" / "workspaces-v1"
    assert dirs.workspaces == tmp_path / "workspaces" and dirs.index == tmp_path / "index"
    assert dirs.outputs() == tmp_path / "cache" / "outputs"  # nothing at the old place: the new one
    (tmp_path / "outputs").mkdir()
    assert dirs.outputs() == tmp_path / "outputs"  # an old pool that is still there is still the pool, until the cleanup moves it
    assert dirs.claude_run() == tmp_path / "cache" / "claude-run"


def test_a_run_chat_whose_job_is_its_own_parent_does_not_loop(tmp_path: Path):
    dirs = ChatDirs.at(tmp_path)
    dirs.bind_jobs(lambda job: "sched-j-11111111-1")  # a job whose parent is one of its own runs
    assert dirs.chat("sched-j-11111111-1") == tmp_path / "chats" / "sched-j-11111111-1" / "jobs" / "j-11111111" / "runs" / "1"


# ---- the notes of a project live in its workspace ------------------------------------------------------------------------------

def test_the_notes_of_a_project_live_in_its_workspace_and_a_snapshot_lands_in_history(tmp_path: Path):
    from chatstore import workspace_notes

    spaces = Workspaces(ChatDirs.at(tmp_path))
    folder = tmp_path / "proj"
    folder.mkdir()
    ws = spaces.create_project("proj", folders=[folder])
    directory = tmp_path / "workspaces" / ws
    notes = workspace_notes.ensure(directory)
    assert notes == directory / "notes.md" and notes.read_text() == workspace_notes.TEMPLATE
    assert (directory / "notes").is_dir() and (directory / "history").is_dir() and not (directory / "notes" / "history").exists()
    assert "NOTES.md" not in [p.name for p in directory.iterdir()]
    assert not list((tmp_path / "workspaces").glob("proj-*"))  # no second, old-style folder is made beside it
    assert workspace_notes.snapshot(directory, "episode-01") is None  # the template alone is not worth a copy
    notes.write_text("# Notes\nthe plan\n", encoding="utf-8")
    copy = workspace_notes.snapshot(directory, "episode-01")
    assert copy is not None and copy.parent == directory / "history" and copy.read_text() == "# Notes\nthe plan\n"
    assert workspace_notes.snapshot(directory, "episode-02") is None  # unchanged: no duplicate


def test_the_old_folder_notes_are_read_only_before_the_migration(tmp_path: Path):
    from chatstore import workspace_notes
    from chatstore.workspaces_plan import legacy_folder_dir

    base = tmp_path / "workspaces"
    folder = tmp_path / "proj"
    folder.mkdir()
    assert workspace_notes.legacy_block(base, folder) == "" and workspace_notes.legacy_allowed(base, folder) == []
    assert not base.exists()  # looking made nothing
    old = legacy_folder_dir(base, folder)
    old.mkdir(parents=True)
    (old / "NOTES.md").write_text("deploy: make ship-it")
    block = workspace_notes.legacy_block(base, folder)
    assert "deploy: make ship-it" in block and "read-only" in block
    assert workspace_notes.legacy_allowed(base, folder) == [old]
    assert sorted(p.name for p in old.iterdir()) == ["NOTES.md"]  # nothing was added beside it


# ---- through the server (how the page makes a chat) ---------------------------------------------------------------------------

def test_the_page_makes_a_chat_over_http_and_its_folder_is_in_its_workspace(tmp_path: Path):
    import threading
    import urllib.error
    import urllib.request

    from chatstore.server import make_server

    store, dirs, _ = rig(tmp_path)
    server = make_server(store, chat_dirs=dirs, allowed_origins={"http://app.local"})
    threading.Thread(target=server.serve_forever, daemon=True).start()

    base = f"http://127.0.0.1:{server.server_port}"
    token = json.load(urllib.request.urlopen(urllib.request.Request(base + "/api/ui-token", headers={"Origin": "http://app.local", "Sec-Fetch-Site": "same-origin"})))['token']

    def post(path: str, body: dict) -> dict:
        req = urllib.request.Request(base + path, data=json.dumps(body).encode(), headers={"content-type": "application/json", "x-margin-ui": token})
        with urllib.request.urlopen(req) as r:
            return json.load(r)

    try:
        post("/api/conversations/add", {"docs": [{"id": CHAT, "name": "x", "lastModified": 1}]})
        stored = post("/api/conversations/get", {"ids": [CHAT]})[0]
        assert stored["workspaceId"] == "c-9ad6d2a6"
        # the page then asks for the chat's own folder and saves it as the cwd: the folder is in the workspace, and the cwd is not kept
        folder = post("/api/chatfolder", {"convId": CHAT})["path"]
        assert Path(folder) == (tmp_path / "workspaces" / "c-9ad6d2a6" / "chats" / CHAT / "work").resolve()
        post("/api/conversations/put", {"docs": [{**stored, "cwd": folder, "name": "renamed"}]})
        again = post("/api/conversations/get", {"ids": [CHAT]})[0]
        assert "cwd" not in again and again["name"] == "renamed" and again["workspaceId"] == "c-9ad6d2a6"
        with pytest.raises(urllib.error.HTTPError) as e:  # a workspace that does not exist is a bad request, nothing is stored
            post("/api/conversations/add", {"docs": [{"id": OTHER, "workspaceId": "nowhere", "lastModified": 1}]})
        assert e.value.code == 400 and post("/api/conversations/get", {"ids": [OTHER]}) == [None]
    finally:
        server.shutdown()


def test_ids_that_start_alike_made_at_the_same_moment_all_get_a_workspace(tmp_path: Path):
    import threading

    store, _, _ = rig(tmp_path)
    errors: list[BaseException] = []

    def make(n: int) -> None:
        try:
            store.add("conversations", [{"id": f"9ad6d2a6-{n:04d}", "lastModified": n}])
        except BaseException as error:  # noqa: BLE001
            errors.append(error)

    threads = [threading.Thread(target=make, args=(n,)) for n in range(12)]
    [t.start() for t in threads]
    [t.join() for t in threads]
    assert errors == []
    assert len({d["workspaceId"] for d in store.all("conversations")}) == 12


def test_the_remembered_workspace_is_dropped_when_a_chat_is_deleted_or_replaced(tmp_path: Path):
    store, dirs, spaces = rig(tmp_path)
    other = spaces.create_project("Other")
    store.add("conversations", [{"id": CHAT, "lastModified": 1}])
    assert dirs.chat(CHAT).parts[-3] == "c-9ad6d2a6"  # looked up, and remembered
    store.delete("conversations", [CHAT])
    store.add("conversations", [{"id": CHAT, "workspaceId": other, "lastModified": 2}])  # the same id made again, in another workspace
    assert dirs.chat(CHAT).parts[-3] == other
    store.delete_where("conversations", "id", "eq", CHAT)
    assert dirs.chat(CHAT) == tmp_path / "chats" / CHAT  # gone: the old place, not a stale workspace
