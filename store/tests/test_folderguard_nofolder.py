"""C-444 S1: the folder guard works with NO folder in the request. The store then judges from the chat's own work folder, named by the store itself
(ChatDirs.work), not from the page's cache. Every link and case attack of the plan runs from there, with real links in a throwaway data folder."""

from __future__ import annotations

import json
import os
import threading
import urllib.error
import urllib.request
from pathlib import Path

import pytest

from chatstore.chatdirs import ChatDirs
from chatstore.db import Store
from chatstore.prefs import Prefs
from chatstore.server import make_server


def post(base: str, body: dict) -> dict:
    req = urllib.request.Request(base + "/api/folderguard/check", data=json.dumps(body).encode(), headers={"content-type": "application/json"})
    with urllib.request.urlopen(req) as r:
        return json.load(r)


def case_insensitive(tmp: Path) -> bool:
    (tmp / "caseprobe").write_text("x")
    return (tmp / "CASEPROBE").exists()


@pytest.fixture
def app(tmp_path: Path):
    data = tmp_path / "home" / ".margin"
    home = tmp_path / "home"
    for d in (data / "chats" / "c2", data / "workspaces", data / "me"):
        d.mkdir(parents=True)
    (data / "chats.db").write_text("secret")
    (data / "chats" / "c2" / "chat.md").write_text("other chat")
    dirs = ChatDirs.at(data)
    server = make_server(Store(":memory:"), chat_dirs=dirs, notes_dir=data / "workspaces", prefs=Prefs(data / "prefs.json"),
                         workspace_file=data / "workspace.json", data_root=data, home=home, allowed_origins={"http://app.local"})
    threading.Thread(target=server.serve_forever, daemon=True).start()
    base = f"http://127.0.0.1:{server.server_port}"
    work = dirs.work("c1").resolve()
    (work / "plain.txt").write_text("fine")
    os.symlink(data / "chats.db", work / "link-file")
    os.symlink(data / "chats" / "c2", work / "link-dir")
    (work / "sub").mkdir()
    os.symlink(data / "chats.db", work / "sub" / "deep-link")
    yield {"base": base, "data": data, "home": home, "work": work, "tmp": tmp_path}
    server.shutdown()


def verdict(app, tool: str, args: dict, conv: str = "c1") -> str:
    return post(app["base"], {"convId": conv, "tool": tool, "args": args})["verdict"]  # no `folder` at all


def test_a_plain_file_in_the_chats_own_work_folder_is_allowed_with_no_folder(app):
    assert verdict(app, "read_file", {"path": "plain.txt"}) == "allow"
    assert verdict(app, "grep_search", {"pattern": "x"}, conv="c3") == "allow"  # a search with no path starts in the chat's work folder (c3 has no links in it)


@pytest.mark.parametrize("tool,args", [
    ("read_file", {"path": "link-file"}),
    ("read_file", {"path": "link-dir/chat.md"}),
    ("read_file", {"path": "sub/deep-link"}),
    ("read_file", {"path": "link-dir/../chats.db"}),
    ("write_file", {"path": "link-dir/../prefs.json", "content": "x"}),
    ("write_file", {"path": "link-file", "content": "x"}),
    ("grep_search", {"pattern": "x"}),  # the work folder holds links into the data folder
    ("grep_search", {"path": "sub", "pattern": "x"}),
])
def test_link_attacks_are_blocked_from_the_work_folder(app, tool, args):
    assert verdict(app, tool, args) == "blocked"


def test_the_data_folder_by_any_spelling_is_blocked_with_no_folder(app):
    data = app["data"]
    assert verdict(app, "read_file", {"path": str(data / "chats.db")}) == "blocked"
    assert verdict(app, "read_file", {"path": "~/.margin/chats.db"}) == "blocked"
    assert verdict(app, "read_file", {"path": str(data / "chats" / "c2" / "chat.md")}) == "blocked"  # another chat's text
    assert verdict(app, "grep_search", {"path": str(app["home"]), "pattern": "x"}) == "blocked"  # above the data folder


def test_case_spellings_are_blocked_where_the_disk_ignores_case(app):
    if not case_insensitive(app["tmp"]):
        pytest.skip("this disk is case-sensitive: an upper-case spelling names a different place")
    for spelled in ("~/.MARGIN/chats.db", "~/.Margin/CHATS.DB", str(app["home"]).upper() + "/.margin/chats.db"):
        assert verdict(app, "read_file", {"path": spelled}) == "blocked", spelled


def test_a_bad_chat_id_or_folder_is_still_refused(app):
    for body in ({"convId": "../x", "tool": "read_file", "args": {}}, {"convId": "c1", "tool": "read_file", "args": {}, "folder": "relative"},
                 {"tool": "read_file", "args": {}}, {"convId": "c1", "tool": "read_file", "args": {}, "folder": 7}):
        with pytest.raises(urllib.error.HTTPError) as e:
            post(app["base"], body)
        assert e.value.code == 400


def test_the_allow_action_still_needs_a_folder(app):
    req = urllib.request.Request(app["base"] + "/api/folderguard/allow", data=json.dumps({"convId": "c1", "dir": str(app["tmp"])}).encode(), headers={"content-type": "application/json"})
    with pytest.raises(urllib.error.HTTPError) as e:
        urllib.request.urlopen(req)
    assert e.value.code in {400, 403}


@pytest.mark.parametrize("command", [
    "cat //{data}/chats.db",  # // before the path
    'cat "$HOME"/.margin/chats.db',  # quoted home, then the path
    "cd ~ && cat .margin/chats.db",  # the data folder named with no anchor
    "cd ~ && cat ./.MARGIN/chats.db",
])
def test_the_shell_scan_sees_the_hard_spellings_with_no_folder(app, command):
    """A courtesy scan (the kernel fence is the protection): the verdict must at least not be a plain allow. `~` is the test's fake home here."""
    home_cmd = command.replace("{data}", str(app["data"]).lstrip("/"))
    assert verdict(app, "exec_shell_command", {"command": home_cmd}) in {"blocked", "ask"}
