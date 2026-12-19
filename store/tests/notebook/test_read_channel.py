"""C-184: a request marked `x-margin-access: read` may only read. Every write on that channel is refused (403)."""

import http.client
import json
import threading
import urllib.error
import urllib.request
from pathlib import Path

import pytest

from chatstore.chatdirs import ChatDirs
from chatstore.db import Store
from chatstore.notebook import Notebook
from chatstore.server import make_server

ORIGIN = "http://app.local"
CONV = {"id": "c1", "name": "keep me", "lastModified": 1, "currNode": "", "forkedFromId": ""}
MARK = {"x-margin-access": "read"}

# every write route in the store's docstring and handlers, one or more per group: each must be refused on the channel
WRITE_ROUTES: list[tuple[str, str]] = [
    ("POST", "/api/conversations/put"), ("POST", "/api/conversations/add"), ("POST", "/api/conversations/delete"),
    ("POST", "/api/conversations/delete-where"), ("POST", "/api/messages/put"), ("POST", "/api/groups/delete"),
    ("POST", "/api/prefs"), ("POST", "/api/prefs/import"), ("POST", "/api/workspace"), ("POST", "/api/folder/transfer"),
    ("POST", "/api/chatfolder"), ("POST", "/api/sandbox/run"), ("POST", "/api/sandbox/reset"), ("POST", "/api/sandbox/mode"),
    ("POST", "/api/browser/run"), ("POST", "/api/shell/run"), ("POST", "/api/notebook/sync"), ("POST", "/api/notebook/rebuild"),
    ("POST", "/api/notebook/summarize"), ("POST", "/api/memory/backfill"), ("POST", "/api/memory/migrate"),
    ("POST", "/api/episodes"), ("POST", "/api/episodes/consolidate"), ("POST", "/api/summarize"), ("POST", "/api/summarizer"),
    ("POST", "/api/schedule/create"), ("POST", "/api/schedule/run"), ("POST", "/api/schedule/rebuild"),
    ("POST", "/api/tasks/create"), ("POST", "/api/updates/read"), ("POST", "/api/catchup/run"), ("POST", "/api/log"),
    ("POST", "/api/model/health/report"), ("POST", "/api/model/interactive"), ("POST", "/api/tools/suggest"),
    ("POST", "/api/web/fetch"), ("POST", "/api/web/search"), ("POST", "/api/folderguard/check"), ("POST", "/api/bridge/hello"),
    ("POST", "/api/google/exchange"), ("POST", "/api/schedule/approver/replace"), ("POST", "/api/workspaces/create"),
    ("POST", "/api/search/config"), ("POST", "/api/outputs/read"), ("POST", "/api/downloads/start"),
    ("POST", "/api/some/route/added/later"), ("POST", "/api/unknown_table/put"), ("POST", "/api/conversations/some-new-action"),
    ("PUT", "/api/connectors/x/permissions"), ("PUT", "/api/conversations/c1"), ("PATCH", "/api/pins"), ("PATCH", "/api/anything"),
]


@pytest.fixture
def server(tmp_path: Path):
    store = Store(":memory:")
    srv = make_server(store, chat_dirs=ChatDirs.at(tmp_path / "data"), tree_background=False, allowed_origins={ORIGIN}, notebook=Notebook(ChatDirs.at(tmp_path / "nb")))
    threading.Thread(target=srv.serve_forever, daemon=True).start()
    yield srv
    srv.shutdown()


def call(server, method: str, path: str, body: object | None = None, headers: dict[str, str] | None = None) -> tuple[int, dict]:
    sent = {"content-type": "application/json", **(headers or {})}
    data = json.dumps(body if body is not None else {}).encode() if method != "GET" else None
    req = urllib.request.Request(f"http://127.0.0.1:{server.server_port}{path}", data=data, headers=sent, method=method)
    try:
        with urllib.request.urlopen(req) as r:
            raw = r.read()
            return r.status, (json.loads(raw) if raw else {})
    except urllib.error.HTTPError as error:
        return error.code, json.load(error)


def names(server) -> list[str]:
    status, rows = call(server, "POST", "/api/conversations/get", {"ids": ["c1"]})
    assert status == 200
    return [row["name"] if row else "(missing)" for row in rows]


def test_every_write_route_is_refused_on_the_read_channel(server) -> None:
    assert call(server, "POST", "/api/conversations/put", {"docs": [CONV]})[0] == 200
    for method, path in WRITE_ROUTES:
        status, body = call(server, method, path, {"docs": [{**CONV, "name": "changed"}], "ids": ["c1"]}, MARK)
        assert status == 403, f"{method} {path} answered {status} on the read channel"
        assert "read-only" in body["error"]
    assert names(server) == ["keep me"]


def test_put_add_delete_and_delete_where_leave_the_row_alone(server) -> None:
    call(server, "POST", "/api/conversations/put", {"docs": [CONV]})
    bodies = {
        "put": {"docs": [{**CONV, "name": "changed"}]},
        "add": {"docs": [{**CONV, "id": "c2"}]},
        "delete": {"ids": ["c1"]},
        "delete-where": {"field": "id", "op": "eq", "value": "c1"},
    }
    for action, body in bodies.items():
        assert call(server, "POST", f"/api/conversations/{action}", body, MARK)[0] == 403
    assert names(server) == ["keep me"]
    assert call(server, "POST", "/api/conversations/get", {"ids": ["c2"]})[1] == [None]


def test_a_valid_page_token_does_not_widen_the_read_channel(server) -> None:
    req = urllib.request.Request(f"http://127.0.0.1:{server.server_port}/api/ui-token", headers={"Origin": ORIGIN, "Sec-Fetch-Site": "same-origin"})
    with urllib.request.urlopen(req) as r:
        token = json.loads(r.read())["token"]
    status, _ = call(server, "POST", "/api/shell/run", {"command": "true"}, {**MARK, "x-margin-ui": token, "x-conversation-id": "c1"})
    assert status == 403


def test_get_and_query_work_on_the_read_channel(server) -> None:
    call(server, "POST", "/api/conversations/put", {"docs": [CONV]})
    assert call(server, "POST", "/api/conversations/get", {"ids": ["c1"]}, MARK)[1][0]["name"] == "keep me"
    status, rows = call(server, "POST", "/api/conversations/query", {"field": "id", "op": "in", "value": ["c1"]}, MARK)
    assert status == 200 and [r["id"] for r in rows] == ["c1"]


def test_gets_work_on_the_read_channel(server) -> None:
    call(server, "POST", "/api/conversations/put", {"docs": [CONV]})
    assert call(server, "GET", "/api/search/messages?q=hello&scope=all", None, MARK)[0] == 200
    assert call(server, "GET", "/api/conversations", None, MARK)[0] == 200
    conv = "9ad6d2a6-aaaa-bbbb-cccc-0123456789ab"
    call(server, "POST", "/api/notebook/sync", {"conv": conv, "messages": [{"id": "m1", "role": "user", "content": "What is the capital of Ghana?", "timestamp": 1_700_000_000_000}]})
    plain = call(server, "GET", f"/api/notebook?conv={conv}&what=index")
    assert plain[0] == 200
    assert call(server, "GET", f"/api/notebook?conv={conv}&what=index", None, MARK) == plain
    assert call(server, "GET", "/api/messages", None, MARK)[0] == 200


def test_any_other_value_is_a_400_never_full_access(server) -> None:
    for value in ("write", "", "readwrite", "no"):
        assert call(server, "POST", "/api/conversations/put", {"docs": [CONV]}, {"x-margin-access": value})[0] == 400
    assert names(server) == ["(missing)"]


def test_without_the_mark_writes_still_work(server) -> None:
    assert call(server, "POST", "/api/conversations/put", {"docs": [CONV]})[0] == 200
    assert call(server, "POST", "/api/conversations/delete", {"ids": ["c1"]})[0] == 200


def test_the_preflight_allows_the_header(server) -> None:
    req = urllib.request.Request(
        f"http://127.0.0.1:{server.server_port}/api/conversations/get", method="OPTIONS",
        headers={"Origin": ORIGIN, "Access-Control-Request-Method": "POST", "Access-Control-Request-Headers": "x-margin-access,content-type"},
    )
    with urllib.request.urlopen(req) as r:
        allowed = r.headers["Access-Control-Allow-Headers"].lower()
    assert r.status == 204 and "x-margin-access" in allowed


def test_a_get_the_tools_do_not_use_is_refused_on_the_channel(server) -> None:
    for path in ("/api/pins?conv=c1", "/api/bridge/next", "/api/prefs", "/api/schedule", "/api/ui-token", "/api/conversations/c1/messages"):
        status, body = call(server, "GET", path, None, MARK)
        assert status == 403 and "read-only" in body["error"], path


def test_a_marked_request_with_a_bad_content_length_gets_a_plain_answer(server) -> None:
    for method, path in (("POST", "/api/conversations/put"), ("PUT", "/api/connectors/x/permissions"), ("PATCH", "/api/pins")):
        conn = http.client.HTTPConnection("127.0.0.1", server.server_port, timeout=5)
        conn.putrequest(method, path)
        for name, value in {**MARK, "content-type": "application/json", "content-length": "abc"}.items():
            conn.putheader(name, value)
        conn.endheaders()
        response = conn.getresponse()
        assert response.status == 403, method
        assert "read-only" in json.loads(response.read())["error"]
        conn.close()
