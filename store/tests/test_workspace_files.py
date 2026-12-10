"""Projects: GET /api/workspaces/files, every file of a project (attached to its chats' messages, and made by the model in their work folders).
Real routes over throwaway folders (the App of test_workspace_routes.py). Another project's files must never show."""

import pytest
from test_workspace_routes import A, B, App

C = "cccccccc-3333-4333-8333-333333333333"


@pytest.fixture
def app(tmp_path):
    made = App(tmp_path)
    yield made
    made.server.shutdown()


def message(app: App, conv: str, mid: str, stamp: int, extra: list[object]) -> None:
    app.store.put("messages", [{"id": mid, "convId": conv, "type": "message", "timestamp": stamp, "role": "user", "content": "hi", "parent": None, "children": [], "extra": extra}])


def project(app: App, name: str, *chats: str) -> str:
    ws = app.post("/api/workspaces/create", {"name": name})[1]["id"]
    for conv in chats:
        assert app.post("/api/workspaces/move", {"conv": conv, "to": ws})[0] == 200
    return ws


def test_lists_attachments_and_work_files_newest_first(app: App):
    app.chat(A, "Essay")
    app.chat(B, "Notes")
    ws = project(app, "School", A, B)
    message(app, A, "m1", 1000, [{"type": "IMAGE", "name": "cat.png", "size": 5, "base64Url": "data:image/png;base64,AAAA"}])
    message(app, B, "m2", 3000, [{"type": "PDF", "name": "paper.pdf", "base64Data": "QUJD", "content": "x", "processedAsImages": False}, {"type": "TEXT", "name": "a.txt", "size": 9, "content": "123456789"}])
    status, body = app.get(f"/api/workspaces/files?id={ws}")
    assert status == 200 and body["total"] == 5
    made = [f for f in body["files"] if f["kind"] == "made"]
    assert [f["name"] for f in made] == ["work/f.txt", "work/f.txt"] and {f["chatId"] for f in made} == {A, B}
    attached = {f["name"]: f for f in body["files"] if f["kind"] == "attached"}
    assert set(attached) == {"cat.png", "paper.pdf", "a.txt"}
    assert attached["cat.png"]["chatId"] == A and attached["cat.png"]["chatName"] == "Essay" and attached["cat.png"]["messageId"] == "m1"
    assert attached["cat.png"]["size"] == 5 and attached["paper.pdf"]["size"] == 3 and attached["paper.pdf"]["type"] == "PDF"
    whens = [f["when"] for f in body["files"]]
    assert whens == sorted(whens, reverse=True)


def test_another_projects_files_never_show(app: App):
    app.chat(A, "Mine")
    app.chat(B, "Theirs")
    ws = project(app, "Mine", A)
    project(app, "Theirs", B)
    message(app, A, "m1", 1000, [{"type": "TEXT", "name": "mine.txt", "size": 1, "content": "x"}])
    message(app, B, "m2", 2000, [{"type": "TEXT", "name": "secret.txt", "size": 1, "content": "x"}])
    body = app.get(f"/api/workspaces/files?id={ws}")[1]
    assert {f["chatId"] for f in body["files"]} == {A}
    assert "secret.txt" not in {f["name"] for f in body["files"]}


def test_limit_and_total(app: App):
    app.chat(A, "Many")
    ws = project(app, "Many", A)
    message(app, A, "m1", 1000, [{"type": "TEXT", "name": f"f{i}.txt", "size": 1, "content": "x"} for i in range(5)])
    body = app.get(f"/api/workspaces/files?id={ws}&limit=2")[1]
    assert len(body["files"]) == 2 and body["total"] == 6 and body["more"] is True
    assert app.get(f"/api/workspaces/files?id={ws}&limit=0")[0] == 400
    assert app.get(f"/api/workspaces/files?id={ws}&limit=abc")[0] == 400
    assert app.get(f"/api/workspaces/files?id={ws}&limit=99999")[1]["more"] is False


def test_empty_missing_and_bad_ids(app: App):
    ws = project(app, "Empty")
    assert app.get(f"/api/workspaces/files?id={ws}")[1] == {"files": [], "total": 0, "more": False}
    assert app.get("/api/workspaces/files?id=nope")[0] == 404
    assert app.get("/api/workspaces/files?id=me")[0] == 404
    assert app.get("/api/workspaces/files?id=../x")[0] == 404
    assert app.get("/api/workspaces/files")[0] == 404


def test_odd_extras_are_skipped_not_fatal(app: App):
    app.chat(A, "Odd")
    ws = project(app, "Odd", A)
    message(app, A, "m1", 1000, [{"type": "TEXT"}, "junk", {"type": "TEXT", "name": 7}, {"type": "TEXT", "name": "ok.txt", "content": "ab"}])
    body = app.get(f"/api/workspaces/files?id={ws}")[1]
    assert [f["name"] for f in body["files"] if f["kind"] == "attached"] == ["ok.txt"]
    assert [f["size"] for f in body["files"] if f["kind"] == "attached"] == [2]
