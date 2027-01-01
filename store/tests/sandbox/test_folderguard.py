"""The outside-the-folder guard: where a file tool's path really leads (symlinks, .., ~, case), and who decides."""

import os
import sys
from pathlib import Path

import pytest

from chatstore.folderguard import FolderAccess, GuardRoots, check
from chatstore.prefs import Prefs


@pytest.fixture
def world(tmp_path: Path):
    """A home with an opened project, a stranger folder, and the chat store's private folder (also reachable by a second name)."""
    home = tmp_path / "home"
    proj = home / "proj"
    other = home / "other"
    data = home / ".margin"
    for d in (proj / "src", other, data / "chats" / "c1", data / "episodes" / "c1", data / "memory"):
        d.mkdir(parents=True)
    (proj / "src" / "a.txt").write_text("a")
    (other / "secret.txt").write_text("s")
    (data / "chats.db").write_text("db")
    (data / "chats" / "c1" / "mine.txt").write_text("m")
    (data / "memory" / "rules.md").write_text("r")
    (home / ".llama-ui-lab").symlink_to(data)  # the old name is a link to the new one
    roots = GuardRoots(data_dir=data, allowed_private=[data / "chats" / "c1", data / "episodes" / "c1", data / "memory" / "rules.md"])
    return {"home": home, "proj": proj, "other": other, "data": data, "roots": roots}


def run(world, tool: str, args: dict, grants: list[str] | None = None, folder: Path | None = None):
    return check(tool, args, folder=folder or world["proj"], home=world["home"], roots=world["roots"], granted=[Path(g) for g in grants or []])


def test_inside_the_folder_is_allowed(world):
    assert run(world, "read_file", {"path": str(world["proj"] / "src" / "a.txt")})["verdict"] == "allow"
    assert run(world, "read_file", {"path": "src/a.txt"})["verdict"] == "allow"  # relative to the folder
    assert run(world, "write_file", {"path": "brand/new/file.txt"})["verdict"] == "allow"  # a file that does not exist yet


def test_outside_asks_and_names_the_real_path(world):
    got = run(world, "read_file", {"path": str(world["other"] / "secret.txt")})
    assert got["verdict"] == "ask"
    assert got["paths"][0]["path"] == str((world["other"] / "secret.txt").resolve())
    assert got["paths"][0]["dir"] == str(world["other"].resolve())


@pytest.mark.parametrize("raw", ["../other/secret.txt", "src/../../other/secret.txt", "./src/./../../other", "src/../../../home/other/secret.txt"])
def test_dotdot_is_followed(world, raw):
    assert run(world, "read_file", {"path": raw})["verdict"] == "ask"


def test_a_symlink_inside_the_folder_that_leads_out_is_outside(world):
    (world["proj"] / "shortcut").symlink_to(world["other"])
    got = run(world, "read_file", {"path": "shortcut/secret.txt"})
    assert got["verdict"] == "ask" and got["paths"][0]["path"] == str((world["other"] / "secret.txt").resolve())
    # a new file written THROUGH the link is outside too, though it does not exist yet
    assert run(world, "write_file", {"path": "shortcut/new.txt"})["verdict"] == "ask"
    # a link to a file
    (world["proj"] / "lnk.txt").symlink_to(world["other"] / "secret.txt")
    assert run(world, "read_file", {"path": "lnk.txt"})["verdict"] == "ask"


def test_dotdot_after_a_symlink_is_resolved_physically(world):
    deep = world["other"] / "deep" / "er"
    deep.mkdir(parents=True)
    (world["proj"] / "hop").symlink_to(deep)
    # hop/.. is other/deep, not proj: the real parent of the link target
    got = run(world, "read_file", {"path": "hop/../.."})
    assert got["verdict"] == "ask"


def test_a_symlink_loop_does_not_hang_or_slip_through(world):
    (world["proj"] / "a").symlink_to(world["proj"] / "b")
    (world["proj"] / "b").symlink_to(world["proj"] / "a")
    assert run(world, "read_file", {"path": "a/x"})["verdict"] in ("allow", "ask")  # no exception, no hang


def test_a_link_into_the_folder_from_outside_is_inside(world):
    (world["other"] / "back").symlink_to(world["proj"])
    assert run(world, "read_file", {"path": str(world["other"] / "back" / "src" / "a.txt")})["verdict"] == "allow"


def test_absolute_paths_and_home(world):
    assert run(world, "read_file", {"path": "/etc/hosts"})["verdict"] == "ask"
    assert run(world, "read_file", {"path": "~/other/secret.txt"})["verdict"] == "ask"
    assert run(world, "read_file", {"path": "~/proj/src/a.txt"})["verdict"] == "allow"
    assert run(world, "read_file", {"path": "$HOME/other"})["verdict"] == "ask"
    assert run(world, "read_file", {"path": "${HOME}/other"})["verdict"] == "ask"
    assert run(world, "read_file", {"path": "~"})["verdict"] == "ask"
    assert run(world, "read_file", {"path": "~nobody-here/x"})["verdict"] == "ask"  # another person's home is never the folder


def test_the_folder_name_as_a_prefix_is_not_inside(world):
    sibling = world["home"] / "proj-evil"
    sibling.mkdir()
    assert run(world, "read_file", {"path": str(sibling / "x")})["verdict"] == "ask"


def test_odd_input_never_slips_through(world):
    assert run(world, "read_file", {"path": "a\x00b"})["verdict"] == "ask"
    assert run(world, "read_file", {"path": "  ../other  "})["verdict"] == "ask"
    assert run(world, "read_file", {"path": ""})["verdict"] == "allow"  # no path: the tool uses the folder
    assert run(world, "read_file", {"path": 5})["verdict"] == "allow"  # not a path at all: nothing to reach
    assert run(world, "read_file", {})["verdict"] == "allow"


@pytest.mark.skipif(sys.platform != "darwin", reason="macOS volumes ignore upper and lower case")
def test_case_tricks_on_a_case_insensitive_disk(world):
    shouty = Path(str(world["other"]).replace("/other", "/OTHER"))
    if not shouty.exists():
        pytest.skip("this disk is case sensitive")
    assert run(world, "read_file", {"path": str(shouty / "secret.txt")})["verdict"] == "ask"
    # the opened folder under another spelling is still the opened folder (and is not a false alarm)
    loud = Path(str(world["proj"]).replace("/proj", "/PROJ"))
    assert run(world, "read_file", {"path": str(loud / "src" / "a.txt")})["verdict"] == "allow"
    # the private folder under another spelling is still private
    assert run(world, "read_file", {"path": str(world["home"] / ".MARGIN" / "chats.db")})["verdict"] == "blocked"


def test_the_private_folder_is_blocked_and_wins(world):
    db = world["data"] / "chats.db"
    assert run(world, "read_file", {"path": str(db)})["verdict"] == "blocked"
    assert run(world, "read_file", {"path": str(world["home"] / ".llama-ui-lab" / "chats.db")})["verdict"] == "blocked"  # the old name
    assert run(world, "read_file", {"path": "~/.margin/chats.db"})["verdict"] == "blocked"
    # even when the person opened the whole home folder, and even with a grant on it
    assert run(world, "read_file", {"path": str(db)}, folder=world["home"])["verdict"] == "blocked"
    assert run(world, "read_file", {"path": str(db)}, grants=[str(world["home"])])["verdict"] == "blocked"
    assert run(world, "read_file", {"path": str(db)}, grants=[str(world["data"])])["verdict"] == "blocked"


def test_a_symlink_to_the_private_folder_is_blocked(world):
    (world["proj"] / "innocent.txt").symlink_to(world["data"] / "chats.db")
    assert run(world, "read_file", {"path": "innocent.txt"})["verdict"] == "blocked"
    (world["proj"] / "dir").symlink_to(world["data"])
    assert run(world, "read_file", {"path": "dir/chats.db"})["verdict"] == "blocked"


def test_this_chats_own_files_are_not_blocked(world):
    assert run(world, "read_file", {"path": str(world["data"] / "chats" / "c1" / "mine.txt")})["verdict"] != "blocked"
    assert run(world, "read_file", {"path": str(world["data"] / "memory" / "rules.md")})["verdict"] != "blocked"
    assert run(world, "read_file", {"path": str(world["data"] / "memory" / "other.md")})["verdict"] == "blocked"
    assert run(world, "read_file", {"path": str(world["data"] / "chats" / "c2" / "x")})["verdict"] == "blocked"  # another chat


def test_a_search_that_would_walk_into_the_private_folder_is_blocked(world):
    assert run(world, "grep_search", {"path": str(world["home"]), "pattern": "x"})["verdict"] == "blocked"
    assert run(world, "file_glob_search", {"path": "/"})["verdict"] == "blocked"
    assert run(world, "read_file", {"path": str(world["home"])})["verdict"] == "ask"  # reading a folder is not a walk


def test_a_grant_covers_that_folder_and_what_is_under_it_only(world):
    sub = world["other"] / "sub"
    sub.mkdir()
    (sub / "f.txt").write_text("f")
    grant = [str(world["other"])]
    assert run(world, "read_file", {"path": str(world["other"] / "secret.txt")}, grants=grant)["verdict"] == "allow"
    assert run(world, "read_file", {"path": str(sub / "f.txt")}, grants=grant)["verdict"] == "allow"
    assert run(world, "read_file", {"path": "/etc/hosts"}, grants=grant)["verdict"] == "ask"
    assert run(world, "read_file", {"path": str(world["home"] / "other-two" / "x")}, grants=grant)["verdict"] == "ask"
    # a link inside the granted folder that leads elsewhere is not covered
    (world["other"] / "escape").symlink_to("/etc")
    assert run(world, "read_file", {"path": str(world["other"] / "escape" / "hosts")}, grants=grant)["verdict"] == "ask"
    # the shell is only scanned, so a grant never covers it: both paths are asked about
    got = run(world, "exec_shell_command", {"command": f"cat {sub}/f.txt /etc/hosts"}, grants=grant)
    assert got["verdict"] == "ask" and len(got["paths"]) == 2


def test_the_shell_never_uses_a_grant(world):
    got = run(world, "exec_shell_command", {"command": f"cat {world['other']}/secret.txt"}, grants=[str(world["other"])])
    assert got["verdict"] == "ask" and got["canRemember"] is False


def test_can_remember_only_for_file_tools_and_never_for_the_root(world):
    assert run(world, "read_file", {"path": str(world["other"] / "secret.txt")})["canRemember"] is True
    assert run(world, "file_glob_search", {"path": "/"})["verdict"] == "blocked"  # walks into the private folder
    assert run(world, "read_file", {"path": "/"})["canRemember"] is False


def test_the_shell_is_scanned_for_obvious_paths(world):
    assert run(world, "exec_shell_command", {"command": "ls src && cat ../other/secret.txt"})["verdict"] == "ask"
    assert run(world, "exec_shell_command", {"command": "echo hi > /dev/null"})["verdict"] == "allow"
    assert run(world, "exec_shell_command", {"command": "cat ~/.margin/chats.db"})["verdict"] == "blocked"
    assert run(world, "exec_shell_command", {"command": "git status && ls src"})["verdict"] == "allow"
    assert run(world, "exec_shell_command", {"command": "curl https://example.com/a/b"})["verdict"] == "allow"  # a web address is not a path


def test_a_glob_in_include_cannot_hide_a_path(world):
    assert run(world, "grep_search", {"path": "src", "include": "/etc/*"})["verdict"] == "ask"
    assert run(world, "grep_search", {"path": "src", "include": "../other/*.txt"})["verdict"] == "ask"
    assert run(world, "grep_search", {"path": "src", "include": "*.py"})["verdict"] == "allow"


def test_a_tool_that_is_not_a_file_tool_is_not_judged(world):
    assert run(world, "get_datetime", {"path": "/etc/hosts"})["verdict"] == "allow"


def test_the_assistants_own_notes_count_as_inside(world):
    roots = GuardRoots(data_dir=world["data"], allowed_private=[], inside=[world["home"] / "notes-of-folder"])
    got = check("write_file", {"path": str(world["home"] / "notes-of-folder" / "progress.md")}, folder=world["proj"], home=world["home"], roots=roots, granted=[])
    assert got["verdict"] == "allow"


# --- the saved decisions -------------------------------------------------------------------------------------------------

def test_grants_are_saved_per_folder_in_prefs(world, tmp_path):
    prefs = Prefs(tmp_path / "prefs.json")
    access = FolderAccess(prefs, world["data"])
    assert access.granted(world["proj"]) == []
    access.allow(world["proj"], world["other"])
    access.allow(world["proj"], world["other"])  # twice is once
    assert access.granted(world["proj"]) == [world["other"].resolve()]
    assert access.granted(world["home"]) == []  # another opened folder has its own list
    assert FolderAccess(Prefs(tmp_path / "prefs.json"), world["data"]).granted(world["proj"]) == [world["other"].resolve()]  # it survives a restart
    assert "Margin.folderAccess" in prefs.all()


def test_a_grant_for_a_bad_place_is_refused(world, tmp_path):
    access = FolderAccess(Prefs(tmp_path / "prefs.json"), world["data"])
    with pytest.raises(ValueError):
        access.allow(world["proj"], Path("/"))
    with pytest.raises(ValueError):
        access.allow(world["proj"], world["other"] / "no-such-folder")
    with pytest.raises(ValueError):
        access.allow(world["proj"], world["other"] / "secret.txt")  # a file, not a folder
    with pytest.raises(ValueError):
        access.allow(world["proj"], world["data"])  # the private folder can never be granted
    with pytest.raises(ValueError):
        access.allow(world["proj"], world["home"] / ".llama-ui-lab")  # nor under its old name
    with pytest.raises(ValueError):
        access.allow(Path("/no/such/opened/folder"), world["other"])


def test_a_broken_grant_list_means_no_grants(world, tmp_path):
    prefs = Prefs(tmp_path / "prefs.json")
    prefs.set("Margin.folderAccess", "{not json")
    access = FolderAccess(prefs, world["data"])
    assert access.granted(world["proj"]) == []
    prefs.set("Margin.folderAccess", '{"%s": "/etc"}' % world["proj"].resolve())  # wrong shape
    assert access.granted(world["proj"]) == []
    assert os.path.exists(tmp_path / "prefs.json")


def test_an_opened_folder_given_by_a_link_still_counts_as_that_folder(world):
    link = world["home"] / "proj-link"
    link.symlink_to(world["proj"])
    assert run(world, "read_file", {"path": str(world["proj"] / "src" / "a.txt")}, folder=link)["verdict"] == "allow"
    assert run(world, "read_file", {"path": str(world["other"] / "secret.txt")}, folder=link)["verdict"] == "ask"
    grant_link = world["home"] / "other-link"
    grant_link.symlink_to(world["other"])
    assert run(world, "read_file", {"path": str(world["other"] / "secret.txt")}, grants=[str(grant_link)])["verdict"] == "allow"


def test_a_shell_question_marks_a_folder_the_fence_never_opens(world):
    """The home folder holds Margin's data folder, so the fence drops it even after "Allow once": the card must be told, not offer a write."""
    (world["home"] / "note.txt").write_text("n")
    home = str(world["home"].resolve())
    got = run(world, "exec_shell_command", {"command": f"echo hi > {home}/new.txt"})
    assert got["verdict"] == "ask"
    assert got["paths"] == [{"path": f"{home}/new.txt", "dir": home, "locked": True}]


def test_a_shell_question_about_an_ordinary_folder_is_not_marked(world):
    target = world["other"].resolve()
    got = run(world, "exec_shell_command", {"command": f"echo hi > {target}/new.txt"})
    assert got["paths"] == [{"path": f"{target}/new.txt", "dir": str(target)}]


def test_a_file_tool_question_is_not_marked(world):
    """Only the shell is fenced this way: the file tools write through llama-server, whose own card is unchanged."""
    got = run(world, "write_file", {"path": str(world["home"] / "new.txt")})
    assert got["verdict"] == "ask" and "locked" not in got["paths"][0]
