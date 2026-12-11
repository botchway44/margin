"""The folder guard and the folder state, over the store's HTTP API with the same wiring the app uses."""

import json
import threading
import urllib.error
import urllib.request
from pathlib import Path

import pytest

from chatstore.chatdirs import ChatDirs
from chatstore.db import Store
from chatstore.prefs import Prefs
from chatstore.server import make_server


def call(base: str, path: str, body: dict | None = None, content_type: str = "application/json", token: str | None = None):
    data = None if body is None else json.dumps(body).encode()
    headers = {"content-type": content_type} if data else {}
    if token:
        headers["x-margin-ui"] = token
    req = urllib.request.Request(base + path, data=data, headers=headers)
    with urllib.request.urlopen(req) as r:
        return json.load(r)


@pytest.fixture
def app(tmp_path: Path):
    data = tmp_path / ".margin"
    home = tmp_path / "home"
    proj, other = home / "proj", home / "other"
    for d in (data / "chats" / "c1", data / "episodes" / "c1", data / "memory", data / "workspaces", proj, other):
        d.mkdir(parents=True)
    (other / "s.txt").write_text("s")
    (data / "chats.db").write_text("x")
    server = make_server(
        Store(":memory:"), chat_dirs=ChatDirs.at(data), notes_dir=data / "workspaces",
        prefs=Prefs(data / "prefs.json"), workspace_file=data / "workspace.json", data_root=data, home=home, allowed_origins={"http://app.local"},
    )
    threading.Thread(target=server.serve_forever, daemon=True).start()
    base = f"http://127.0.0.1:{server.server_port}"
    token = json.load(urllib.request.urlopen(urllib.request.Request(base + "/api/ui-token", headers={"Origin": "http://app.local", "Sec-Fetch-Site": "same-origin"})))["token"]
    yield {"token": token, "base": base, "proj": proj, "other": other, "data": data, "home": home, "tmp": tmp_path}
    server.shutdown()


def guard(app, tool, args, conv="c1", folder=None):
    return call(app["base"], "/api/folderguard/check", {"convId": conv, "tool": tool, "args": args, "folder": str(folder or app["proj"])})


def test_check_allows_asks_and_blocks(app):
    assert guard(app, "read_file", {"path": "x.txt"})["verdict"] == "allow"
    got = guard(app, "read_file", {"path": str(app["other"] / "s.txt")})
    assert got["verdict"] == "ask" and got["canRemember"] is True and got["paths"][0]["dir"] == str(app["other"].resolve())
    assert guard(app, "read_file", {"path": str(app["data"] / "chats.db")})["verdict"] == "blocked"


def test_check_also_says_when_the_chats_folder_is_gone(app):
    assert guard(app, "read_file", {"path": "x"})["folderStatus"] == "ok"
    gone = app["tmp"] / "was-here"
    assert guard(app, "read_file", {"path": "x"}, folder=gone)["folderStatus"] == "missing"


def test_this_chats_own_folder_and_notes_are_not_blocked_but_another_chats_is(app):
    assert guard(app, "read_file", {"path": str(app["data"] / "chats" / "c1" / "a")})["verdict"] == "allow"
    assert guard(app, "read_file", {"path": str(app["data"] / "chats" / "c1" / "episodes" / "ep-01.md")})["verdict"] == "allow"
    assert guard(app, "read_file", {"path": str(app["data"] / "chats" / "c2" / "a")})["verdict"] == "blocked"
    assert guard(app, "read_file", {"path": str(app["data"] / "me" / "rules.md")})["verdict"] == "allow"


def test_always_allow_is_remembered_for_that_folder_only(app):
    path = str(app["other"] / "s.txt")
    call(app["base"], "/api/folderguard/allow", {"folder": str(app["proj"]), "dir": str(app["other"])}, token=app["token"])
    assert guard(app, "read_file", {"path": path})["verdict"] == "allow"
    third = app["tmp"] / "third"
    third.mkdir()
    assert guard(app, "read_file", {"path": path}, folder=third)["verdict"] == "ask"  # another opened folder has its own list
    saved = json.loads((app["data"] / "prefs.json").read_text())
    assert "Margin.folderAccess" in saved


def test_allowing_the_private_folder_or_a_file_is_refused(app):
    for target in (app["data"], app["other"] / "s.txt", Path("/")):
        with pytest.raises(urllib.error.HTTPError) as e:
            call(app["base"], "/api/folderguard/allow", {"folder": str(app["proj"]), "dir": str(target)}, token=app["token"])
        assert e.value.code == 400


def test_the_grant_list_cannot_be_written_through_the_settings(app):
    with pytest.raises(urllib.error.HTTPError) as e:
        call(app["base"], "/api/prefs", {"key": "Margin.folderAccess", "value": json.dumps({str(app["proj"]): ["/"]})})
    assert e.value.code == 400


def test_bad_requests_are_refused_plainly(app):
    for body in ({}, {"tool": "read_file"}, {"convId": "../x", "tool": "read_file", "args": {}, "folder": "/"}, {"convId": "c1", "tool": "read_file", "args": [], "folder": "/"}):
        with pytest.raises(urllib.error.HTTPError) as e:
            call(app["base"], "/api/folderguard/check", body)
        assert e.value.code == 400
    with pytest.raises(urllib.error.HTTPError) as e:
        call(app["base"], "/api/folderguard/check", {"convId": "c1", "tool": "read_file", "args": {}, "folder": "/"}, content_type="text/plain")
    assert e.value.code == 415


# --- C-26: a folder that went away -------------------------------------------------------------------------------------

def test_workspace_remembers_a_folder_that_went_away_and_says_so(app):
    def ws(body=None):
        return call(app["base"], "/api/workspace" if body is not None else "/api/workspace/remembered", body, token=app["token"])

    assert ws()["status"] == "none"
    ws({"path": str(app["proj"])})
    got = ws()
    assert got["status"] == "ok" and got["saved"] == str(app["proj"].resolve())
    app["proj"].rmdir()
    got = ws()
    assert got["path"] is None and got["saved"] == str(app["proj"].resolve()) and got["status"] == "missing"
    ws({"path": None})  # "open without a folder" clears it
    got = ws()
    assert got["saved"] is None and got["status"] == "none"


def test_folder_status_tells_missing_file_and_unreadable_apart(app):
    locked = app["home"] / "locked"
    locked.mkdir()
    locked.chmod(0)
    try:
        f = app["other"] / "s.txt"
        got = call(app["base"], "/api/folders/status", {"paths": [str(app["proj"]), str(app["home"] / "gone"), str(f), str(locked), "relative", ""]})["statuses"]
    finally:
        locked.chmod(0o700)
    assert got[str(app["proj"])] == "ok"
    assert got[str(app["home"] / "gone")] == "missing"
    assert got[str(f)] == "notfolder"
    assert got[str(locked)] == "unreadable"
    assert got["relative"] == "missing"
    with pytest.raises(urllib.error.HTTPError) as e:
        call(app["base"], "/api/folders/status", {"paths": "nope"})
    assert e.value.code == 400


def test_always_allow_needs_the_page_token(app):
    """Only a click on the permission card (the page, with its token) may add a grant: a bare request, or a wrong token, is refused and grants nothing."""
    path = str(app["other"] / "s.txt")
    for token in (None, "wrong"):
        with pytest.raises(urllib.error.HTTPError) as e:
            call(app["base"], "/api/folderguard/allow", {"folder": str(app["proj"]), "dir": str(app["other"])}, token=token)
        assert e.value.code == 403
    assert guard(app, "read_file", {"path": path})["verdict"] == "ask"  # nothing was granted
