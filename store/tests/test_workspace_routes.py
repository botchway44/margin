"""Workspaces W4: the Projects HTTP routes over the same wiring the app uses (workspace_routes.py). Throwaway folders; the page token is required for writes."""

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
from chatstore.workspaces import ConversationRules, Workspaces

UI = {"Origin": "http://app.local", "Sec-Fetch-Site": "same-origin"}
A = "aaaaaaaa-1111-4111-8111-111111111111"
B = "bbbbbbbb-2222-4222-8222-222222222222"


class App:
    def __init__(self, tmp: Path) -> None:
        self.home = tmp / "home"
        self.data = self.home / ".margin"
        self.home.mkdir(parents=True)
        self.dirs = ChatDirs.at(self.data)
        self.store = Store(":memory:")
        rules = ConversationRules(self.store, Workspaces(self.dirs, self.home))
        self.store.bind_rules(rules)
        self.dirs.bind_workspaces(rules.workspace_of)
        self.server = make_server(self.store, chat_dirs=self.dirs, notes_dir=self.data / "workspaces", prefs=Prefs(self.data / "prefs.json"),
                                  workspace_file=self.data / "workspace.json", data_root=self.data, home=self.home, tree_background=False, allowed_origins={"http://app.local"})
        threading.Thread(target=self.server.serve_forever, daemon=True).start()
        self.base = f"http://127.0.0.1:{self.server.server_port}"
        self.token = self.get("/api/ui-token", UI)[1]["token"]

    def get(self, path: str, headers: dict | None = None):
        try:
            with urllib.request.urlopen(urllib.request.Request(self.base + path, headers=headers or {})) as r:
                return r.status, json.load(r)
        except urllib.error.HTTPError as error:
            return error.code, json.load(error)

    def post(self, path: str, body: dict, token: str | None = ""):
        headers = {"content-type": "application/json"}
        if token is not None:
            headers["x-margin-ui"] = self.token if token == "" else token
        try:
            with urllib.request.urlopen(urllib.request.Request(self.base + path, json.dumps(body).encode(), headers)) as r:
                return r.status, json.load(r)
        except urllib.error.HTTPError as error:
            return error.code, json.load(error)

    def chat(self, conv: str, name: str) -> None:
        self.store.put("conversations", [{"id": conv, "name": name, "lastModified": 1_700_000_000_000}])
        (self.dirs.chat(conv) / "work").mkdir(parents=True)
        (self.dirs.chat(conv) / "work" / "f.txt").write_text(conv)


@pytest.fixture
def app(tmp_path: Path):
    made = App(tmp_path)
    yield made
    made.server.shutdown()


def test_writes_need_the_page_token(app: App):
    app.chat(A, "One")
    for token in (None, "wrong"):
        status, _ = app.post("/api/workspaces/create", {"name": "X"}, token)
        assert status == 403
    assert app.get("/api/workspaces")[1] == {"workspaces": []}


def test_make_a_project_from_a_chat_then_see_it_move_and_delete(app: App):
    app.chat(A, "One")
    app.chat(B, "Two")
    assert app.get(f"/api/workspaces/of?conv={A}")[1] == {"project": None}
    status, made = app.post("/api/workspaces/promote", {"id": app.store.get_many("conversations", [A])[0]["workspaceId"], "name": "Spanish"})
    assert status == 200
    ws = made["id"]
    assert app.get(f"/api/workspaces/of?conv={A}")[1]["project"] == {"id": ws, "name": "Spanish", "project": True}
    assert app.post("/api/workspaces/move", {"conv": B, "to": ws})[1]["cwdReset"] is False
    rows = app.get("/api/workspaces")[1]["workspaces"]
    assert [(r["id"], r["chats"]) for r in rows] == [(ws, 2)]
    one = app.get(f"/api/workspaces/one?id={ws}")[1]
    assert {c["id"] for c in one["chats"]} == {A, B}
    status, gone = app.post("/api/workspaces/delete", {"id": ws})
    assert status == 200 and gone["kept"] == 2
    assert app.get("/api/workspaces")[1] == {"workspaces": []}
    assert (app.dirs.chat(A) / "work" / "f.txt").read_text() == A


def test_attach_levels_and_detach_through_the_routes(app: App):
    ws = app.post("/api/workspaces/create", {"name": "Proj"})[1]["id"]
    folder = app.home / "CS329Z"
    folder.mkdir()
    status, got = app.post("/api/workspaces/attach", {"id": ws, "path": str(folder), "access": "ask"})
    assert status == 200 and got["access"] == "ask"
    assert app.post("/api/workspaces/attach", {"id": ws, "path": str(folder), "access": "always"})[1]["access"] == "always"
    assert app.get(f"/api/workspaces/one?id={ws}")[1]["folders"][0]["access"] == "always"
    other = app.post("/api/workspaces/create", {"name": "Other"})[1]["id"]
    assert app.get(f"/api/workspaces/with-folder?path={folder}&except={other}")[1]["projects"] == [{"id": ws, "name": "Proj"}]
    assert app.post("/api/workspaces/attach", {"id": ws, "path": str(folder), "access": "sometimes"})[0] == 400
    assert app.post("/api/workspaces/attach", {"id": ws, "path": str(app.data), "access": "ask"})[0] == 400
    assert app.post("/api/workspaces/detach", {"id": ws, "path": str(folder)})[0] == 200
    assert app.get(f"/api/workspaces/one?id={ws}")[1]["folders"] == []
    assert folder.is_dir()


def test_bad_requests_say_what_is_wrong(app: App):
    assert app.post("/api/workspaces/move", {"conv": A, "to": "nope"})[0] == 400
    assert app.post("/api/workspaces/create", {"name": ""})[0] == 400
    assert app.post("/api/workspaces/delete", {"id": "me"})[0] == 400
    assert app.get("/api/workspaces/one?id=nope")[0] == 404
