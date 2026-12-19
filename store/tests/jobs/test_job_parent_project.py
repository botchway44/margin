"""A job row says which project its parent chat is in, so the Scheduled page can show "From <project> > <chat>"."""

import json
import threading
import urllib.request
from pathlib import Path

from chatstore.chatdirs import ChatDirs
from chatstore.db import Store
from chatstore.jobparent import parent_project
from chatstore.schedule import JobBook, RunResult, Scheduler
from chatstore.server import make_server
from chatstore.updates import Updates
from chatstore.workspaces import ConversationRules, Workspaces

IN_PROJECT = "6f1c2d3e-aaaa-4bbb-8ccc-0123456789ab"
LOOSE = "7a2d3e4f-bbbb-4ccc-8ddd-123456789abc"


def test_parent_project_names_the_projects_of_a_jobs_chat() -> None:
    names = {"chat-1": "Sheffield"}
    assert parent_project({"parent": "chat-1"}, names.get) == "Sheffield"
    assert parent_project({"parent": "chat-2"}, names.get) is None
    assert parent_project({"parent": None}, names.get) is None
    assert parent_project({}, names.get) is None
    assert parent_project({"parent": 7}, names.get) is None


def test_the_schedule_list_carries_parent_project(tmp_path: Path) -> None:
    dirs = ChatDirs.at(tmp_path / "data")
    store = Store(str(tmp_path / "c.db"))
    spaces = Workspaces(dirs)
    rules = ConversationRules(store, spaces)
    store.bind_rules(rules)
    dirs.bind_workspaces(rules.workspace_of)
    project = spaces.create_project("Sheffield")
    store.put("conversations", [{"id": IN_PROJECT, "name": "Spanish", "lastModified": 5, "currNode": "m", "workspaceId": project},
                                {"id": LOOSE, "name": "Loose chat", "lastModified": 6, "currNode": "m"}])
    sched = Scheduler(JobBook(tmp_path / "sched"), lambda job, stop: RunResult("ok"), Updates(tmp_path / "u.json"))
    server = make_server(store, 0, scheduler=sched, chat_dirs=dirs)
    threading.Thread(target=server.serve_forever, daemon=True).start()
    base = f"http://127.0.0.1:{server.server_port}"

    def post(path: str, body: dict) -> dict:
        req = urllib.request.Request(base + path, json.dumps(body).encode(), {"content-type": "application/json"})
        with urllib.request.urlopen(req) as r:
            return json.load(r)

    try:
        job = {"prompt": "Teach me five words", "schedule": "every 2h"}
        post("/api/schedule/create", {**job, "name": "In project", "parent": IN_PROJECT})
        post("/api/schedule/create", {**job, "name": "Loose", "parent": LOOSE})
        post("/api/schedule/create", {**job, "name": "No chat"})
        with urllib.request.urlopen(base + "/api/schedule") as r:
            rows = {j["name"]: j for j in json.load(r)["jobs"]}
        assert rows["In project"]["parentProject"] == "Sheffield" and rows["In project"]["parentTitle"] == "Spanish"
        assert rows["Loose"]["parentProject"] is None and rows["Loose"]["parentTitle"] == "Loose chat"
        assert rows["No chat"]["parentProject"] is None
    finally:
        server.shutdown()
