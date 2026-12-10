"""Workspaces folder guard: the allowed list, grants in folders.json, the page's list, and the attacks the vector file cannot set up on its own."""

from __future__ import annotations

import json
import os
import urllib.error
from pathlib import Path

import pytest

from chatstore.chatdirs import ChatDirs
from chatstore.folderguard import GuardRoots, check, through_legacy
from chatstore.guardscope import aliases, allowed_private, attached_always, straight
from chatstore.jobguard import make_refuse
from chatstore.workspaces import WorkspaceError
from wsguard_world import World, call, touch


@pytest.fixture
def world(tmp_path: Path):
    w = World(tmp_path)
    yield w
    w.close()


def post(w: World, path: str, body: dict):
    return call(w.base, path, body)


def folders_json(w: World, ws: str) -> dict:
    return json.loads((w.data / "workspaces" / ws / "folders.json").read_text())


# ---- ChatDirs.allowed_for ----------------------------------------------------------------------------------------------------------

def test_allowed_for_is_me_the_chat_and_its_own_workspaces_notes_only(world: World):
    got = world.dirs.allowed_for("a1")
    base = world.data / "workspaces" / "alpha"
    assert got == [world.data / "me", world.dirs.chat("a1"), *(base / n for n in ("rules.md", "progress.md", "notes.md", "notes", "history", "WORKSPACE.md"))]
    assert not any("beta" in str(p) or "schedule" in str(p) or p.name in ("workspace.json", "folders.json") for p in got)


def test_a_chat_with_no_workspace_gets_the_old_two_places(tmp_path: Path):
    dirs = ChatDirs.at(tmp_path)
    assert dirs.allowed_for("c1") == [tmp_path / "me", tmp_path / "chats" / "c1"]
    dirs.bind_workspaces(lambda conv: "me")  # a run chat of a job with no chat: `me` is no workspace folder
    assert dirs.allowed_for("c1") == [tmp_path / "me", tmp_path / "chats" / "c1"]
    dirs.bind_workspaces(lambda conv: "../beta")  # a stored id that is a path is never used
    assert dirs.workspace_of("c1") is None


def test_the_prefix_neighbours_are_not_allowed(world: World):
    allowed = [str(p) for p in world.dirs.allowed_for("a1")]
    for neighbour in (world.paths["a10"], world.paths["alphabet"] + "/notes.md", world.paths["alpha"] + "/notes.md.bak"):
        assert not any(neighbour == a or neighbour.startswith(a.rstrip("/") + "/") for a in allowed), neighbour


# ---- straight paths -----------------------------------------------------------------------------------------------------------------

def test_a_workspace_folder_that_is_a_link_to_another_workspace_gives_no_notes(world: World, tmp_path: Path):
    link = world.data / "workspaces" / "evil"
    link.symlink_to(world.data / "workspaces" / "beta")
    world.store.put("conversations", [{"id": "e1", "name": "e1", "lastModified": 1, "workspaceId": "evil"}])
    kept = allowed_private(world.dirs, "e1", world.data)
    assert not any("evil" in str(p) for p in kept) and world.data / "me" in kept
    assert post(world, "/api/folderguard/check", {"convId": "e1", "tool": "read_file", "args": {"path": str(world.data / "workspaces" / "beta" / "notes.md")}, "folder": str(world.home / "proj")})["verdict"] == "blocked"
    assert post(world, "/api/folderguard/check", {"convId": "e1", "tool": "read_file", "args": {"path": str(link / "notes.md")}, "folder": str(world.home / "proj")})["verdict"] == "blocked"


def test_straight_means_no_link_on_the_way_or_at_the_end(tmp_path: Path):
    data = tmp_path / "data"
    (data / "a" / "b").mkdir(parents=True)
    (data / "x").symlink_to(data / "a")
    assert straight(data / "a" / "b", data) and straight(data / "a" / "nope", data)
    assert not straight(data / "x", data) and not straight(data / "x" / "b", data)
    assert not straight(tmp_path / "other", data)
    alias = tmp_path / "alias"
    alias.symlink_to(data)
    assert not straight(alias / "a", data)  # spelled through a link: not where it says it is


def test_the_old_data_folder_name_and_the_current_one_are_both_listed_for_the_page(tmp_path: Path):
    assert aliases(tmp_path / ".margin") == [tmp_path / ".llama-ui-lab"]
    assert aliases(tmp_path / ".llama-ui-lab") == [tmp_path / ".margin"]
    assert aliases(tmp_path / "elsewhere") == [tmp_path / ".margin", tmp_path / ".llama-ui-lab"]


# ---- grants live in folders.json ----------------------------------------------------------------------------------------------------

def test_attached_always_lists_only_always_folders_that_are_really_there(world: World):
    assert attached_always(world.dirs, "a1", world.data) == [(world.home / "proj").resolve()]
    assert attached_always(world.dirs, "b1", world.data) == [(world.home / "betaproj").resolve()]
    assert attached_always(world.dirs, "solo", world.data) == []
    (world.home / "proj").rename(world.home / "proj-moved")
    assert attached_always(world.dirs, "a1", world.data) == []  # a folder that went away grants nothing


def test_a_tampered_folders_json_cannot_grant_the_disk_or_the_data_folder(world: World):
    path = world.data / "workspaces" / "alpha" / "folders.json"
    items = [{"path": p, "label": f"f{i}", "added": 1, "access": "always"} for i, p in enumerate(["/", str(world.data), str(world.data / "schedule"), str(world.home / ".llama-ui-lab"), "relative/dir", str(world.home / "outside")])]
    path.write_text(json.dumps({"version": 1, "folders": items}))
    assert attached_always(world.dirs, "a1", world.data) == [(world.home / "outside").resolve()]
    path.write_text(json.dumps({"version": 1, "folders": [{"path": str(world.home / "outside"), "label": "o", "added": 1, "access": "ALWAYS"}, {"path": str(world.home / "docs"), "label": "d", "added": 1, "access": True}]}))
    assert attached_always(world.dirs, "a1", world.data) == []  # only the exact word counts
    path.write_text("{not json")
    assert attached_always(world.dirs, "a1", world.data) == []


def test_always_allow_from_the_card_attaches_the_folder_to_the_chats_workspace_only(world: World):
    s = str(world.home / "docs" / "d.txt")
    ask = {"convId": "a1", "tool": "read_file", "args": {"path": s}, "folder": world.paths["proj"]}
    assert post(world, "/api/folderguard/check", ask)["verdict"] == "ask"
    post(world, "/api/folderguard/allow", {"convId": "a1", "folder": world.paths["proj"], "dir": str(world.home / "docs")})
    assert post(world, "/api/folderguard/check", ask)["verdict"] == "allow"
    assert {f["path"]: f["access"] for f in folders_json(world, "alpha")["folders"]}[str((world.home / "docs").resolve())] == "always"
    assert post(world, "/api/folderguard/check", {**ask, "convId": "b1"})["verdict"] == "ask"  # another project is not told
    assert post(world, "/api/folderguard/check", {**ask, "convId": "solo"})["verdict"] == "ask"
    again = len(folders_json(world, "alpha")["folders"])
    post(world, "/api/folderguard/allow", {"convId": "a2", "folder": world.paths["proj"], "dir": str(world.home / "docs")})  # a second chat in the project: once is once
    assert len(folders_json(world, "alpha")["folders"]) == again
    assert not (world.data / "prefs.json").read_text().count("folderAccess")  # nothing went to the settings


def test_the_grant_never_covers_the_shell(world: World):
    post(world, "/api/folderguard/allow", {"convId": "a1", "folder": world.paths["proj"], "dir": str(world.home / "docs")})
    shell = {"convId": "a1", "tool": "exec_shell_command", "args": {"command": f"ls {world.home}/docs"}, "folder": world.paths["a1"] + "/work"}
    assert post(world, "/api/folderguard/check", shell)["verdict"] == "ask"


@pytest.mark.parametrize("target", ["data", "schedule", "alias", "root", "file", "gone", "relative", "link-to-data"])
def test_a_grant_for_a_bad_place_is_refused_and_writes_nothing(world: World, target: str):
    link = world.home / "to-data"
    link.symlink_to(world.data)
    dirs = {"data": str(world.data), "schedule": str(world.data / "schedule"), "alias": str(world.home / ".llama-ui-lab"), "root": "/", "file": str(world.home / "outside" / "s.txt"),
            "gone": str(world.home / "no-such"), "relative": "outside", "link-to-data": str(link)}
    before = (world.data / "workspaces" / "alpha" / "folders.json").read_text()
    with pytest.raises(urllib.error.HTTPError) as e:
        post(world, "/api/folderguard/allow", {"convId": "a1", "folder": world.paths["proj"], "dir": dirs[target]})
    assert e.value.code == 400
    assert (world.data / "workspaces" / "alpha" / "folders.json").read_text() == before


def test_a_chat_with_no_workspace_still_uses_the_old_list_in_the_settings(world: World, tmp_path: Path):
    assert world.dirs.workspace_of("x-nobody") is None  # a chat the store has no record of (or one stored before workspaces)
    post(world, "/api/folderguard/allow", {"convId": "x-nobody", "folder": world.paths["proj"], "dir": str(world.home / "outside")})
    assert "folderAccess" in (world.data / "prefs.json").read_text()
    got = post(world, "/api/folderguard/check", {"convId": "x-nobody", "tool": "read_file", "args": {"path": str(world.home / "outside" / "s.txt")}, "folder": world.paths["proj"]})
    assert got["verdict"] == "allow"


def test_attaching_refuses_what_it_must_and_keeps_one_entry_per_folder(world: World):
    for ws, folder in (("nope", world.home / "docs"), ("me", world.home / "docs"), ("alpha", world.data), ("alpha", Path("/")), ("alpha", world.home / "proj" / "src" / "a.txt")):
        with pytest.raises(WorkspaceError):
            world.spaces.attach(ws, folder, "always")
    with pytest.raises(WorkspaceError):
        world.spaces.attach("alpha", world.home / "docs", "sometimes")
    link = world.home / "docs-link"
    link.symlink_to(world.home / "docs")
    got = world.spaces.attach("alpha", link, "always")  # the same folder through a link: one entry, its level changed
    assert got.path == str((world.home / "docs").resolve()) and got.access == "always"
    assert [f.path for f in world.spaces.folders("alpha")].count(str((world.home / "docs").resolve())) == 1
    assert sorted(f.label for f in world.spaces.folders("alpha")) == ["docs", "proj"]
    assert "docs" in (world.data / "workspaces" / "alpha" / "WORKSPACE.md").read_text()  # the view follows


# ---- the page asks the store for its list ------------------------------------------------------------------------------------------

def test_the_memory_answer_carries_the_allowed_list_and_the_data_folder_names(world: World):
    got = call(world.base, "/api/memory?conv=a1")
    assert got["allowed"] == [str(p) for p in allowed_private(world.dirs, "a1", world.data, [])]
    assert str(world.dirs.chat("a1")) in got["allowed"] and str(world.data / "workspaces" / "alpha" / "notes.md") in got["allowed"]
    assert not any("beta" in p or "a2" in p for p in got["allowed"])
    assert got["aliases"] == [str(world.home / ".llama-ui-lab")] and got["dataDir"] == str(world.data)
    assert call(world.base, "/api/memory")["allowed"] == [str(world.data / "me")]


# ---- attacks on the pieces ---------------------------------------------------------------------------------------------------------

def test_a_relative_opened_folder_is_refused(world: World):
    with pytest.raises(urllib.error.HTTPError) as e:
        post(world, "/api/folderguard/check", {"convId": "a1", "tool": "read_file", "args": {"path": "x"}, "folder": "a1/work"})
    assert e.value.code == 400


@pytest.mark.parametrize("raw", ["/data/NOTEBOOKS/c1", "/data/Notebooks/c1/x", "/data/notebookſ/c1", "/data/memory", "/data/MEMORY/rules.md", "/data/me/../episodes/c1"])
def test_the_old_names_are_refused_by_text_in_any_spelling(tmp_path: Path, raw: str):
    data = tmp_path / "data"
    for name in ("notebooks", "episodes", "memory", "me"):
        (data / name).mkdir(parents=True)
    legacy = [data / "notebooks", data / "episodes", data / "memory"]
    assert through_legacy(raw.replace("/data", str(data), 1), legacy) is True


@pytest.mark.parametrize("raw", ["/data/me/x", "/data/notebooks-old/c1", "/data/chats/c1/notebook", "/elsewhere/notebooks/c1", "/data/work/memory/x"])
def test_the_old_names_check_does_not_catch_other_folders(tmp_path: Path, raw: str):
    data = tmp_path / "data"
    for name in ("notebooks", "episodes", "memory", "me", "work"):
        (data / name).mkdir(parents=True)
    assert through_legacy(raw.replace("/data", str(data), 1), [data / "notebooks", data / "episodes", data / "memory"]) is False


def test_a_hard_link_to_a_private_file_is_refused_a_write_but_a_lone_file_is_fine(world: World):
    refuse = make_refuse(world.dirs, lambda _job: None, "a1")
    mine = world.dirs.chat("a1") / "work" / "mine.txt"
    touch(mine)
    assert refuse(str(mine), True, False) is False and refuse(str(mine), False, False) is False
    link = world.dirs.chat("a1") / "work" / "alias.txt"
    os.link(world.data / "schedule" / "jobs.json", link)
    assert refuse(str(link), True, False) is True and refuse(str(link), False, False) is False  # a read is allowed (a link to a pin file is still that file)
    assert refuse(str(world.data / "schedule" / "jobs.json"), True, False) is True  # the original is a "linked" file too: it is not in any allowed list anyway


def test_job_and_episode_rules_hold_for_a_chat_folder_in_a_workspace(world: World):
    job = world.dirs.chat("a1") / "jobs" / "j-aaaaaaaa"
    owned = make_refuse(world.dirs, lambda j: "a1" if j == "j-aaaaaaaa" else None, "a1")
    other = make_refuse(world.dirs, lambda j: "a2" if j == "j-aaaaaaaa" else None, "a1")
    assert owned(str(job / "rules.md"), True, False) is False and owned(str(job / "progress.md"), True, False) is False
    assert owned(str(job / "job.json"), True, False) is True and owned(str(job / "runs" / "r1.json"), True, False) is True
    assert other(str(job / "rules.md"), True, False) is True  # the parent is not this chat
    assert owned(str(job / "job.json"), False, False) is False  # a chat reads its own jobs
    assert owned(str(world.dirs.chat("a1") / "episodes" / "node-01.md"), True, False) is True
    assert owned(str(world.dirs.chat("a1") / "episodes" / "node-01.md"), False, False) is False
    assert owned(str(world.dirs.chat("a1") / "EPISODES" / "node-01.md"), True, False) is True
    assert owned(str(world.dirs.chat("a1") / "work" / "pins.jsonl"), True, False) is False  # a file the model made in its own work folder


def test_the_same_job_and_pin_rules_still_hold_for_a_chat_not_moved_yet(tmp_path: Path):
    dirs = ChatDirs.at(tmp_path)
    folder = tmp_path / "chats" / "c1"
    refuse = make_refuse(dirs, lambda _job: None, "c1")
    assert refuse(str(folder / "pins.jsonl"), True, False) and refuse(str(folder / "episodes" / "node-01.md"), True, False) and refuse(str(folder / "jobs" / "j-aaaaaaaa" / "job.json"), True, False)
    assert not refuse(str(folder / "work" / "x"), True, False)


def test_workspace_writes_follow_the_table(world: World):
    refuse = make_refuse(world.dirs, lambda _job: None, "a1")
    base = world.data / "workspaces" / "alpha"
    for name in ("rules.md", "progress.md", "notes.md", "RULES.MD", "notes/a.md", "notes/sub/b.md", "Notes/c.md"):
        assert refuse(str(base / name), True, False) is False, name
    for name in ("workspace.json", "folders.json", "WORKSPACE.md", "history/h1.md", "history/new.md", "HISTORY/x", "other.md", "notes.md.bak", "notesſ.md2", "chats/a1/x"):
        assert refuse(str(base / name), True, False) is True or name == "chats/a1/x", name
    assert refuse(str(base / "history" / "h1.md"), False, False) is False and refuse(str(base / "folders.json"), False, False) is False  # reading: the allowed list decides


def test_the_guard_unit_with_the_workspaces_list_and_a_chat_folder_that_is_a_prefix_of_another(world: World):
    roots = GuardRoots(data_dir=world.data, allowed_private=allowed_private(world.dirs, "a1", world.data), refuse=make_refuse(world.dirs, lambda _job: None, "a1"))
    for path, want in ((world.paths["a1"] + "/x", "allow"), (world.paths["a10"] + "/x", "blocked"), (world.paths["a1"] + "0/x", "blocked"), (world.paths["a1"][:-1] + "/x", "blocked")):
        assert check("read_file", {"path": path}, folder=world.home / "proj", home=world.home, roots=roots, granted=[])["verdict"] == want, path


# ---- review fixes -------------------------------------------------------------------------------------------------------------------

def test_attaching_refuses_a_folder_that_contains_the_data_folder_and_the_home_folder(world: World):
    for folder in (world.home, world.home.parent):
        with pytest.raises(WorkspaceError):
            world.spaces.attach("alpha", folder, "always")
    with pytest.raises(urllib.error.HTTPError) as e:
        post(world, "/api/folderguard/allow", {"convId": "a1", "folder": world.paths["proj"], "dir": str(world.home)})
    assert e.value.code == 400
    assert [f.label for f in world.spaces.folders("alpha")] == ["proj", "docs"]


def test_a_tampered_folders_json_cannot_grant_a_folder_that_contains_the_data_folder(world: World):
    path = world.data / "workspaces" / "alpha" / "folders.json"
    path.write_text(json.dumps({"version": 1, "folders": [{"path": str(world.home), "label": "h", "added": 1, "access": "always"}]}))
    assert attached_always(world.dirs, "a1", world.data) == []
    got = post(world, "/api/folderguard/check", {"convId": "a1", "tool": "read_file", "args": {"path": str(world.home / "outside" / "s.txt")}, "folder": world.paths["a1"] + "/work"})
    assert got["verdict"] == "ask"


def test_a_me_run_chat_is_not_a_chat_with_no_workspace(world: World):
    run = "sched-j-bbbbbbbb-r1"
    assert world.dirs.workspace_of(run) is None and world.dirs.is_unplaced(run) is False
    assert world.dirs.is_unplaced("x-nobody") is True
    assert allowed_private(world.dirs, run, world.data, [world.data / "workspaces" / "beta" / "notes.md"]) == world.dirs.allowed_for(run)


def test_the_home_folder_itself_is_refused_even_when_the_data_folder_is_elsewhere(world: World, tmp_path: Path):
    from chatstore.workspaces import Workspaces
    elsewhere_home = world.home / "outside"  # a home that does not hold the data folder
    spaces = Workspaces(world.dirs, elsewhere_home)
    with pytest.raises(WorkspaceError, match="home folder"):
        spaces.attach("alpha", elsewhere_home, "always")
    assert attached_always(world.dirs, "a1", world.data, home=world.home / "proj") == []  # proj is "home" here: a tampered entry for it grants nothing
