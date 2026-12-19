"""Every route that needs the app page's token (x-margin-ui), over a real server on an ephemeral port.

Each answers 403 without the token and with a wrong one, and does NOT answer 403 with the right one. The probes have no side effects: a body that is not JSON
(or `{}` where the check comes after the body is read), a throwaway data folder, a memory keychain, a launchctl that fails the test if it is ever called.
The list is derived from server.py: `test_the_table_covers_every_function_that_checks_the_token` fails when a function checks the token and is not in HANDLERS.
"""

from __future__ import annotations

import ast
import http.client
import json
import socket
import threading
from collections.abc import Callable, Iterator
from dataclasses import dataclass

import pytest

from chatstore import downloads_routes, pagetoken, pins_routes, workspace_routes
from chatstore.chatdirs import ChatDirs
from chatstore.db import Store
from chatstore.google import GoogleAccounts
from chatstore.keychain import MemoryKeychain
from chatstore.launchagent import Launchd
from chatstore.prefs import Prefs
from chatstore.schedule import JobBook, RunResult, Scheduler
from chatstore.server import make_server
from repo_paths import SRC

UI_ORIGIN = "http://app.local"
SERVER_PY = SRC / "chatstore" / "server.py"
MESSAGE = "this needs the app page's token (x-margin-ui)"
NOT_JSON = b"this is not json"


@dataclass(frozen=True)
class Gated:
    handler: str  # the function in server.py that checks the token
    method: str
    path: str
    body: bytes = NOT_JSON  # `{}` where the route reads its body before it checks the token


# One entry per route that checks the token. The `handler` column is checked against server.py by the test below.
ROUTES: list[Gated] = [
    Gated("_do_PUT", "PUT", "/api/connectors/google/permissions"),
    Gated("_shell_jobs", "GET", "/api/shell/jobs"),
    Gated("_do_GET", "GET", "/api/shell/mode"),  # is the headless fence usable here; checks the token inline in the GET dispatcher
    Gated("_shell_jobs", "DELETE", "/api/shell/jobs"),
    Gated("_shell_jobs", "POST", "/api/shell/jobs/detach"),
    Gated("_shell", "POST", "/api/shell/run"),
    Gated("_shell", "POST", "/api/shell/stream"),
    Gated("_outputs_read", "POST", "/api/outputs/read"),
    Gated("_ui_post", "POST", "/api/outputs/save"),
    Gated("_watcher_post", "POST", "/api/watcher/install"),
    Gated("_watcher_post", "POST", "/api/watcher/remove"),
    Gated("_search_config_post", "POST", "/api/search/config"),
    Gated("_updates_handle", "POST", "/api/updates/u-00000001/handle"),
    Gated("_schedule_post", "POST", "/api/schedule/rebuild"),
    Gated("_google_post", "POST", "/api/google/disconnect"),
    Gated("_google_post", "POST", "/api/google/tool"),
    Gated("_google_post", "POST", "/api/google/client"),
    Gated("_google_post", "POST", "/api/google/client/remove"),
    Gated("_memory_me_note", "POST", "/api/memory/me-note"),
    Gated("_ui_post", "POST", "/api/memory/learned-undo"),
    Gated("_ui_post", "POST", "/api/memory/learned-answer"),
    Gated("_ui_post", "POST", "/api/memory/learned-remove"),
    *[Gated("_ui_post", "POST", f"/api/downloads/{a}") for a in downloads_routes.ACTIONS],
    *[Gated("_ui_post", "POST", f"/api/workspaces/{a}") for a in workspace_routes.ACTIONS],
    *[Gated("_pins_body", "POST", f"/api/pins/{a}") for a in pins_routes.ACTIONS],
    Gated("_pins_body", "PATCH", "/api/pins"),
    Gated("_board_put", "PUT", "/api/chats/c1/board"),
    Gated("_board_put", "PUT", "/api/chats/c1/board/export/png"),
    Gated("_folder_guard", "POST", "/api/folderguard/allow"),
    Gated("_set_workspace", "POST", "/api/workspace"),
]
HANDLERS = {r.handler for r in ROUTES}

# Open on purpose, so they must NOT answer 403 without the token.
OPEN = [
    Gated("_google_post", "POST", "/api/google/exchange"),  # the sign-in page comes back from Google with no token; the bridge session is its proof
    Gated("_folder_guard", "POST", "/api/folderguard/check"),
]


def never_runs(job: dict, should_stop: Callable[[], bool]) -> RunResult:
    raise AssertionError("no job runs in this test")


def forbidden_launchctl(args: list[str]) -> tuple[int, str]:
    raise AssertionError(f"launchctl must never run in this test: {args}")


@dataclass
class App:
    host: str
    port: int
    token: str

    def send(self, route: Gated, token: str | None, content_type: str = "application/json") -> tuple[int, bytes]:
        headers = {"content-type": content_type, "content-length": str(len(route.body))}
        if token is not None:
            headers["x-margin-ui"] = token
        conn = http.client.HTTPConnection(self.host, self.port, timeout=10)
        try:
            conn.request(route.method, route.path, route.body, headers)
            reply = conn.getresponse()
            return reply.status, reply.read()
        finally:
            conn.close()


@pytest.fixture(scope="module")
def app(tmp_path_factory: pytest.TempPathFactory) -> Iterator[App]:
    tmp = tmp_path_factory.mktemp("token")
    data, home = tmp / ".margin", tmp / "home"
    for d in (data / "chats", data / "workspaces", home):
        d.mkdir(parents=True)
    dirs = ChatDirs.at(data)
    scheduler = Scheduler(JobBook(data), never_runs)
    server = make_server(
        Store(":memory:"), chat_dirs=dirs, notes_dir=data / "workspaces", prefs=Prefs(data / "prefs.json"), workspace_file=data / "workspace.json",
        data_root=data, home=home, allowed_origins={UI_ORIGIN}, scheduler=scheduler, google=GoogleAccounts(MemoryKeychain()),
        watcher=Launchd(run=forbidden_launchctl, directory=tmp / "agents", log_dir=tmp / "logs", run_script=tmp / "run.sh"), tree_background=False,
    )
    threading.Thread(target=server.serve_forever, daemon=True).start()
    conn = http.client.HTTPConnection("127.0.0.1", server.server_port, timeout=10)
    conn.request("GET", "/api/ui-token", headers={"Origin": UI_ORIGIN, "Sec-Fetch-Site": "same-origin"})
    token = json.loads(conn.getresponse().read())["token"]
    conn.close()
    yield App("127.0.0.1", server.server_port, token)
    server.shutdown()


def ids(routes: list[Gated]) -> list[str]:
    return [f"{r.method} {r.path}" for r in routes]


@pytest.mark.parametrize("route", ROUTES, ids=ids(ROUTES))
def test_no_token_is_403(app: App, route: Gated) -> None:
    status, body = app.send(route, None)
    assert status == 403 and json.loads(body) == {"error": MESSAGE}


@pytest.mark.parametrize("route", ROUTES, ids=ids(ROUTES))
def test_an_empty_token_is_403(app: App, route: Gated) -> None:
    status, body = app.send(route, "")
    assert status == 403 and json.loads(body) == {"error": MESSAGE}


@pytest.mark.parametrize("route", ROUTES, ids=ids(ROUTES))
def test_a_wrong_token_is_403(app: App, route: Gated) -> None:
    for wrong in ("wrong", app.token[:-1], app.token + "x", app.token.upper()):
        status, body = app.send(route, wrong)
        assert status == 403 and json.loads(body) == {"error": MESSAGE}, wrong


@pytest.mark.parametrize("route", ROUTES, ids=ids(ROUTES))
def test_the_right_token_is_not_403(app: App, route: Gated) -> None:
    status, body = app.send(route, app.token)
    assert status not in (403, 500), body
    assert MESSAGE not in body.decode()


@pytest.mark.parametrize("route", OPEN, ids=ids(OPEN))
def test_the_open_routes_do_not_ask_for_the_token(app: App, route: Gated) -> None:
    status, _ = app.send(route, None)
    assert status != 403


def test_the_token_is_checked_before_the_content_type(app: App) -> None:
    for route in ROUTES:
        if route.method in ("GET", "DELETE"):
            continue
        status, _ = app.send(route, None, content_type="text/plain")
        assert status == 403, route


def own_calls(fn: ast.FunctionDef) -> Iterator[str]:
    """The names of the methods this function calls itself (not the ones in a function nested inside it)."""
    todo: list[ast.AST] = list(fn.body)
    while todo:
        node = todo.pop()
        if isinstance(node, ast.FunctionDef | ast.Lambda):
            continue
        if isinstance(node, ast.Call) and isinstance(node.func, ast.Attribute):
            yield node.func.attr
        todo.extend(ast.iter_child_nodes(node))


def test_the_table_covers_every_function_that_checks_the_token() -> None:
    """A check is a call to compare_digest, or to the shared helper (named _token_refused in server.py)."""
    tree = ast.parse(SERVER_PY.read_text())
    found = {fn.name for fn in ast.walk(tree) if isinstance(fn, ast.FunctionDef) and fn.name != "_token_refused"
             and {"compare_digest", "_token_refused"} & set(own_calls(fn))}
    assert found == HANDLERS


def test_matches_fails_closed_on_a_missing_or_empty_header_even_when_the_expected_token_is_empty() -> None:
    assert pagetoken.matches("abc", "abc") is True
    assert pagetoken.matches(None, "abc") is False
    assert pagetoken.matches("", "abc") is False
    assert pagetoken.matches(None, "") is False
    assert pagetoken.matches("", "") is False
    assert pagetoken.matches("abd", "abc") is False


def test_every_comparison_goes_through_hmac_compare_digest(app: App, monkeypatch: pytest.MonkeyPatch) -> None:
    seen: list[tuple[bytes, bytes]] = []
    real = pagetoken.hmac.compare_digest

    def spy(a: bytes, b: bytes) -> bool:
        seen.append((a, b))
        return real(a, b)

    monkeypatch.setattr(pagetoken.hmac, "compare_digest", spy)
    for route in ROUTES:
        seen.clear()
        app.send(route, "wrong")
        assert len(seen) == 1 and seen[0][0] == b"wrong" and seen[0][1] == app.token.encode(), route


REBUILD = Gated("_schedule_post", "POST", "/api/schedule/rebuild")


def rebuild_post(app: App, body: bytes, token: str | None, content_type: str = "application/json", declared: int | None = None) -> int:
    headers = {"content-type": content_type, "content-length": str(len(body) if declared is None else declared)}
    if token is not None:
        headers["x-margin-ui"] = token
    conn = http.client.HTTPConnection(app.host, app.port, timeout=10)
    try:
        conn.request("POST", REBUILD.path, body, headers)
        return conn.getresponse().status
    finally:
        conn.close()


def rebuild_status_before_body(app: App, body: bytes, token: str | None, content_type: str = "application/json", declared: int | None = None) -> tuple[int, bool]:
    """POST headers only, read the status, and only THEN try the body.

    Returns (status, answered_before_body). A server that rejects before reading the
    body answers while the body is still unsent, so the status arrives first and the
    race between our body send and the server closing (a reset) cannot hide it.
    """
    lines = [f"POST {REBUILD.path} HTTP/1.1", f"Host: {app.host}:{app.port}", f"content-type: {content_type}", f"content-length: {len(body) if declared is None else declared}", "Connection: close"]
    if token is not None:
        lines.append(f"x-margin-ui: {token}")
    with socket.create_connection((app.host, app.port), timeout=10) as sock:
        sock.sendall(("\r\n".join(lines) + "\r\n\r\n").encode())
        raw = b""
        while b"\r\n" not in raw:
            chunk = sock.recv(4096)
            if not chunk:
                break
            raw += chunk
        status = int(raw.split(b" ", 2)[1])
        try:  # the body is sent only now; the server may already have closed
            sock.sendall(body)
        except OSError:
            pass
    return status, True


def test_rebuild_without_the_token_is_403_before_any_body_is_sent(app: App) -> None:
    # Headers only, body never sent: the 403 must arrive anyway, so nothing was waiting on the body.
    big = b"x" * (200 * 1024)
    assert rebuild_status_before_body(app, big, None) == (403, True)  # not 413
    assert rebuild_status_before_body(app, big, "wrong") == (403, True)
    assert rebuild_status_before_body(app, b"{}", None, declared=10**12) == (403, True)


def test_rebuild_without_the_token_is_403_whatever_the_body_or_type(app: App) -> None:
    big = b"x" * (200 * 1024)
    assert rebuild_status_before_body(app, big, None)[0] == 403  # not 413
    assert rebuild_status_before_body(app, big, "wrong")[0] == 403
    assert rebuild_post(app, b"not json", None) == 403  # not 400
    assert rebuild_post(app, b"{}", None, content_type="text/plain") == 403  # not 415
    assert rebuild_status_before_body(app, b"{}", None, declared=10**12)[0] == 403  # a huge declared length is not read either


def test_rebuild_from_the_apps_own_origin_without_the_token_is_403(app: App) -> None:
    conn = http.client.HTTPConnection(app.host, app.port, timeout=10)
    conn.request("POST", REBUILD.path, b"{}", {"content-type": "application/json", "content-length": "2", "Origin": UI_ORIGIN, "Sec-Fetch-Site": "same-origin"})
    assert conn.getresponse().status == 403
    conn.close()


def test_rebuild_with_the_read_channel_header_alone_is_403(app: App) -> None:
    conn = http.client.HTTPConnection(app.host, app.port, timeout=10)
    conn.request("POST", REBUILD.path, b"{}", {"content-type": "application/json", "content-length": "2", "x-margin-access": "read"})
    assert conn.getresponse().status == 403
    conn.close()


def test_rebuild_with_the_right_token_reaches_the_rebuild_as_before(app: App) -> None:
    # this fixture's store has no job folders, so the rebuild itself answers its usual 400 (as before the change): the token gate was passed
    # (the 200 path is covered in test_jobfolders.py)
    assert rebuild_post(app, b"{}", app.token) == 400
    assert rebuild_post(app, b"", app.token) == 400


def test_rebuild_with_the_right_token_and_a_non_json_type_is_415(app: App) -> None:
    assert rebuild_post(app, b"{}", app.token, content_type="text/plain") == 415


def test_rebuild_with_the_right_token_and_an_oversize_body_is_413(app: App) -> None:
    assert rebuild_post(app, b"x" * (65 * 1024), app.token) == 413  # the server drains a refused body, so a plain post reads the 413
