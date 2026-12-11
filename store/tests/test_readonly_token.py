"""Tests for C-184: read-only token for model-callable tools.

Covers:
- GET /api/read-only-token returns a token only to an allowed origin (same protection as /api/ui-token).
- POST /api/<table>/get with x-margin-readonly header → 200 (read allowed).
- POST /api/<table>/query with x-margin-readonly header → 200 (read allowed).
- POST /api/<table>/put with x-margin-readonly header → 403 (write refused).
- POST /api/<table>/add with x-margin-readonly header → 403 (write refused).
- POST /api/<table>/delete with x-margin-readonly header → 403 (write refused).
- POST /api/<table>/delete-where with x-margin-readonly header → 403 (write refused).
- POST /api/<table>/put with x-margin-ui header → 200 (UI write allowed).
- POST /api/<table>/put with no token → 403 (no token refused).
- POST /api/<table>/get with no token → 403 (no token refused).
"""

import json
import threading
import urllib.error
import urllib.request
from pathlib import Path

import pytest

from chatstore.chatdirs import ChatDirs
from chatstore.db import Store
from chatstore.server import make_server

CHAT = "9ad6d2a6-aaaa-bbbb-cccc-0123456789ab"


@pytest.fixture
def server(tmp_path: Path):
    """Start a test server."""
    store = Store(":memory:")
    srv = make_server(
        store,
        chat_dirs=ChatDirs.at(tmp_path / "margin-data"),
        tree_background=False,
        allowed_origins={"http://app.local"},
    )
    threading.Thread(target=srv.serve_forever, daemon=True).start()
    yield srv
    srv.shutdown()


def get_ui_token(server) -> str:
    """Fetch the UI token from the server."""
    req = urllib.request.Request(
        f"http://127.0.0.1:{server.server_port}/api/ui-token",
        headers={"Origin": "http://app.local", "Sec-Fetch-Site": "same-origin"},
    )
    with urllib.request.urlopen(req) as r:
        return json.loads(r.read())["token"]


def get_readonly_token(server) -> str:
    """Fetch the read-only token from the server."""
    req = urllib.request.Request(
        f"http://127.0.0.1:{server.server_port}/api/read-only-token",
        headers={"Origin": "http://app.local", "Sec-Fetch-Site": "same-origin"},
    )
    with urllib.request.urlopen(req) as r:
        return json.loads(r.read())["token"]


def call(
    server,
    method: str,
    path: str,
    body: dict | None = None,
    headers: dict[str, str] | None = None,
) -> tuple[int, dict]:
    """Make an HTTP request with optional extra headers."""
    hdrs: dict[str, str] = {"content-type": "application/json"}
    if headers:
        hdrs.update(headers)
    data = json.dumps(body).encode() if body is not None else None
    req = urllib.request.Request(
        f"http://127.0.0.1:{server.server_port}{path}",
        data=data,
        headers=hdrs,
        method=method,
    )
    try:
        with urllib.request.urlopen(req) as r:
            raw_body = r.read()
            return r.status, (json.loads(raw_body) if raw_body else {})
    except urllib.error.HTTPError as error:
        return error.code, json.load(error)


# ---------------------------------------------------------------- read-only token endpoint


def test_readonly_token_endpoint_returns_token(server) -> None:
    """GET /api/read-only-token returns a token to an allowed origin."""
    token = get_readonly_token(server)
    assert isinstance(token, str) and len(token) > 10


def test_readonly_token_endpoint_refuses_bad_origin(server) -> None:
    """GET /api/read-only-token refuses a request from a bad origin."""
    req = urllib.request.Request(
        f"http://127.0.0.1:{server.server_port}/api/read-only-token",
        headers={"Origin": "http://evil.com", "Sec-Fetch-Site": "same-origin"},
    )
    with pytest.raises(urllib.error.HTTPError) as exc_info:
        urllib.request.urlopen(req)
    assert exc_info.value.code == 403


def test_readonly_token_endpoint_refuses_cross_site(server) -> None:
    """GET /api/read-only-token refuses a cross-site request."""
    req = urllib.request.Request(
        f"http://127.0.0.1:{server.server_port}/api/read-only-token",
        headers={"Origin": "http://app.local", "Sec-Fetch-Site": "cross-site"},
    )
    with pytest.raises(urllib.error.HTTPError) as exc_info:
        urllib.request.urlopen(req)
    assert exc_info.value.code == 403


def test_readonly_token_is_different_from_ui_token(server) -> None:
    """The read-only token is a different secret from the UI token."""
    ui = get_ui_token(server)
    ro = get_readonly_token(server)
    assert ui != ro


# ---------------------------------------------------------------- generic table CRUD with read-only token


def test_get_with_readonly_token_allowed(server) -> None:
    """POST /api/conversations/get with x-margin-readonly → 200."""
    ro = get_readonly_token(server)
    status, body = call(server, "POST", "/api/conversations/get", {"ids": [CHAT]}, {"x-margin-readonly": ro})
    assert status == 200


def test_query_with_readonly_token_allowed(server) -> None:
    """POST /api/conversations/query with x-margin-readonly → 200."""
    ro = get_readonly_token(server)
    status, body = call(server, "POST", "/api/conversations/query",
                        {"field": "name", "op": "eq", "value": "x"}, {"x-margin-readonly": ro})
    assert status == 200


def test_put_with_readonly_token_refused(server) -> None:
    """POST /api/conversations/put with x-margin-readonly → 403."""
    ro = get_readonly_token(server)
    status, body = call(server, "POST", "/api/conversations/put",
                        {"docs": [{"id": CHAT, "name": "x", "lastModified": 1}]}, {"x-margin-readonly": ro})
    assert status == 403


def test_add_with_readonly_token_refused(server) -> None:
    """POST /api/conversations/add with x-margin-readonly → 403."""
    ro = get_readonly_token(server)
    status, body = call(server, "POST", "/api/conversations/add",
                        {"docs": [{"id": CHAT, "name": "x", "lastModified": 1}]}, {"x-margin-readonly": ro})
    assert status == 403


def test_delete_with_readonly_token_refused(server) -> None:
    """POST /api/conversations/delete with x-margin-readonly → 403."""
    ro = get_readonly_token(server)
    status, body = call(server, "POST", "/api/conversations/delete",
                        {"ids": [CHAT]}, {"x-margin-readonly": ro})
    assert status == 403


def test_delete_where_with_readonly_token_refused(server) -> None:
    """POST /api/conversations/delete-where with x-margin-readonly → 403."""
    ro = get_readonly_token(server)
    status, body = call(server, "POST", "/api/conversations/delete-where",
                        {"field": "name", "op": "eq", "value": "x"}, {"x-margin-readonly": ro})
    assert status == 403


# ---------------------------------------------------------------- generic table CRUD with UI token


def test_put_with_ui_token_allowed(server) -> None:
    """POST /api/conversations/put with x-margin-ui → 200."""
    ui = get_ui_token(server)
    # First add a chat so put has something to update
    call(server, "POST", "/api/conversations/add",
         {"docs": [{"id": CHAT, "name": "x", "lastModified": 1}]}, {"x-margin-ui": ui})
    status, body = call(server, "POST", "/api/conversations/put",
                        {"docs": [{"id": CHAT, "name": "renamed", "lastModified": 2}]}, {"x-margin-ui": ui})
    assert status == 200


def test_add_with_ui_token_allowed(server) -> None:
    """POST /api/conversations/add with x-margin-ui → 200."""
    ui = get_ui_token(server)
    status, body = call(server, "POST", "/api/conversations/add",
                        {"docs": [{"id": CHAT, "name": "x", "lastModified": 1}]}, {"x-margin-ui": ui})
    assert status == 200


# ---------------------------------------------------------------- generic table CRUD with no token


def test_put_without_token_refused(server) -> None:
    """POST /api/conversations/put with no token → 403."""
    status, body = call(server, "POST", "/api/conversations/put",
                        {"docs": [{"id": CHAT, "name": "x", "lastModified": 1}]})
    assert status == 403


def test_get_without_token_refused(server) -> None:
    """POST /api/conversations/get with no token → 403."""
    status, body = call(server, "POST", "/api/conversations/get", {"ids": [CHAT]})
    assert status == 403


def test_wrong_readonly_token_refused(server) -> None:
    """POST /api/conversations/get with a wrong x-margin-readonly → 403."""
    status, body = call(server, "POST", "/api/conversations/get",
                        {"ids": [CHAT]}, {"x-margin-readonly": "wrong-token"})
    assert status == 403


def test_wrong_ui_token_refused(server) -> None:
    """POST /api/conversations/put with a wrong x-margin-ui → 403."""
    status, body = call(server, "POST", "/api/conversations/put",
                        {"docs": [{"id": CHAT, "name": "x", "lastModified": 1}]}, {"x-margin-ui": "wrong-token"})
    assert status == 403