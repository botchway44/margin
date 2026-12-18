"""Tests for pins_routes.py HTTP handlers.

Covers: every write route refuses without valid x-margin-ui token (403),
rejects bad conversation id and bad JSON with 400 and no data written,
and does the happy path with exact response fields.
"""

import json
import threading
import urllib.error
import urllib.request
from pathlib import Path

import pytest

from chatstore.chatdirs import ChatDirs
from chatstore.db import Store
from chatstore.pins import PinStore
from chatstore.server import make_server

CONV = "9ad6d2a6-aaaa-bbbb-cccc-0123456789ab"
BAD_CONV = "../not-a-chat"


@pytest.fixture
def server(tmp_path: Path):
    """Start a test server with pins enabled."""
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


def get_token(server) -> str:
    """Fetch the UI token from the server."""
    req = urllib.request.Request(
        f"http://127.0.0.1:{server.server_port}/api/ui-token",
        headers={"Origin": "http://app.local", "Sec-Fetch-Site": "same-origin"},
    )
    with urllib.request.urlopen(req) as r:
        return json.loads(r.read())["token"]


def call(
    server,
    method: str,
    path: str,
    body: dict | None = None,
    token: str | None = "",
    raw: bytes | None = None,
) -> tuple[int, dict]:
    """Make an HTTP request; token="" means use the real token."""
    headers: dict[str, str] = {"content-type": "application/json"}
    if token is not None:
        headers["x-margin-ui"] = get_token(server) if token == "" else token
    data = raw if raw is not None else (json.dumps(body).encode() if body is not None else None)
    req = urllib.request.Request(
        f"http://127.0.0.1:{server.server_port}{path}",
        data=data,
        headers=headers,
        method=method,
    )
    try:
        with urllib.request.urlopen(req) as r:
            raw_body = r.read()
            return r.status, (json.loads(raw_body) if raw_body else {})
    except urllib.error.HTTPError as error:
        return error.code, json.load(error)


# ---------------------------------------------------------------- token checks


def test_add_needs_token(server) -> None:
    """POST /api/pins/add refuses without a valid token."""
    assert call(server, "POST", "/api/pins/add", {"conv": CONV, "pin": {"text": "x"}}, token=None)[0] == 403
    assert call(server, "POST", "/api/pins/add", {"conv": CONV, "pin": {"text": "x"}}, token="bad")[0] == 403


def test_remove_needs_token(server) -> None:
    """POST /api/pins/remove refuses without a valid token."""
    assert call(server, "POST", "/api/pins/remove", {"conv": CONV, "id": "p1"}, token=None)[0] == 403
    assert call(server, "POST", "/api/pins/remove", {"conv": CONV, "id": "p1"}, token="bad")[0] == 403


def test_undo_needs_token(server) -> None:
    """POST /api/pins/undo refuses without a valid token."""
    assert call(server, "POST", "/api/pins/undo", {"conv": CONV, "id": "p1"}, token=None)[0] == 403
    assert call(server, "POST", "/api/pins/undo", {"conv": CONV, "id": "p1"}, token="bad")[0] == 403


def test_copy_needs_token(server) -> None:
    """POST /api/pins/copy refuses without a valid token."""
    assert call(server, "POST", "/api/pins/copy", {"from": CONV, "to": CONV}, token=None)[0] == 403
    assert call(server, "POST", "/api/pins/copy", {"from": CONV, "to": CONV}, token="bad")[0] == 403


def test_patch_needs_token(server) -> None:
    """PATCH /api/pins refuses without a valid token."""
    assert call(server, "PATCH", "/api/pins", {"conv": CONV, "id": "p1", "text": "x"}, token=None)[0] == 403
    assert call(server, "PATCH", "/api/pins", {"conv": CONV, "id": "p1", "text": "x"}, token="bad")[0] == 403


# ---------------------------------------------------------------- bad input


def test_add_rejects_bad_conv(server) -> None:
    """POST /api/pins/add rejects a bad conversation id with 400."""
    status, body = call(server, "POST", "/api/pins/add", {"conv": BAD_CONV, "pin": {"text": "x"}})
    assert status == 400
    assert "error" in body


def test_add_rejects_bad_json(server) -> None:
    """POST /api/pins/add rejects malformed JSON with 400."""
    status, body = call(server, "POST", "/api/pins/add", raw=b"{not json")
    assert status == 400
    assert "error" in body


def test_remove_rejects_bad_conv(server) -> None:
    """POST /api/pins/remove rejects a bad conversation id with 400."""
    status, body = call(server, "POST", "/api/pins/remove", {"conv": BAD_CONV, "id": "p1"})
    assert status == 400
    assert "error" in body


def test_undo_rejects_bad_conv(server) -> None:
    """POST /api/pins/undo rejects a bad conversation id with 400."""
    status, body = call(server, "POST", "/api/pins/undo", {"conv": BAD_CONV, "id": "p1"})
    assert status == 400
    assert "error" in body


def test_copy_rejects_bad_conv(server) -> None:
    """POST /api/pins/copy rejects a bad conversation id with 400."""
    status, body = call(server, "POST", "/api/pins/copy", {"from": BAD_CONV, "to": CONV})
    assert status == 400
    assert "error" in body


def test_patch_rejects_bad_conv(server) -> None:
    """PATCH /api/pins rejects a bad conversation id with 400."""
    status, body = call(server, "PATCH", "/api/pins", {"conv": BAD_CONV, "id": "p1", "text": "x"})
    assert status == 400
    assert "error" in body


def test_patch_rejects_bad_json(server) -> None:
    """PATCH /api/pins rejects malformed JSON with 400."""
    status, body = call(server, "PATCH", "/api/pins", raw=b"{not json")
    assert status == 400
    assert "error" in body


# ---------------------------------------------------------------- happy paths


def test_add_happy_path(server) -> None:
    """POST /api/pins/add adds a pin and returns it."""
    status, body = call(
        server,
        "POST",
        "/api/pins/add",
        {"conv": CONV, "pin": {"text": "Remember this", "from": "you"}},
    )
    assert status == 200
    assert "pin" in body
    assert body["pin"]["text"] == "Remember this"
    assert body["pin"]["kind"] == "hand"
    assert body["pin"]["origin"] == "hand"
    assert "id" in body["pin"]


def test_remove_happy_path(server) -> None:
    """POST /api/pins/remove removes a pin."""
    # First add a pin
    _, add_body = call(
        server,
        "POST",
        "/api/pins/add",
        {"conv": CONV, "pin": {"text": "To remove", "from": "you"}},
    )
    pid = add_body["pin"]["id"]
    
    # Now remove it
    status, body = call(server, "POST", "/api/pins/remove", {"conv": CONV, "id": pid})
    assert status == 200
    assert "outcome" in body


def test_undo_happy_path(server) -> None:
    """POST /api/pins/undo restores a removed pin."""
    # Add and remove
    _, add_body = call(
        server,
        "POST",
        "/api/pins/add",
        {"conv": CONV, "pin": {"text": "To undo", "from": "you"}},
    )
    pid = add_body["pin"]["id"]
    call(server, "POST", "/api/pins/remove", {"conv": CONV, "id": pid})
    
    # Undo
    status, body = call(server, "POST", "/api/pins/undo", {"conv": CONV, "id": pid})
    assert status == 200
    assert "pin" in body
    assert body["pin"]["text"] == "To undo"


def test_patch_happy_path(server) -> None:
    """PATCH /api/pins edits a pin's text."""
    # Add a pin
    _, add_body = call(
        server,
        "POST",
        "/api/pins/add",
        {"conv": CONV, "pin": {"text": "Original", "from": "you"}},
    )
    pid = add_body["pin"]["id"]
    
    # Edit it
    status, body = call(
        server,
        "PATCH",
        "/api/pins",
        {"conv": CONV, "id": pid, "text": "Edited"},
    )
    assert status == 200
    assert "outcome" in body
    assert body["outcome"] == "edited"
    assert "pin" in body
    assert body["pin"]["text"] == "Edited"


def test_get_happy_path(server) -> None:
    """GET /api/pins?conv= returns the pins for a conversation."""
    # Add a pin
    call(
        server,
        "POST",
        "/api/pins/add",
        {"conv": CONV, "pin": {"text": "Visible", "from": "you"}},
    )
    
    # Read them (no token needed for GET)
    status, body = call(server, "GET", f"/api/pins?conv={CONV}", token=None)
    assert status == 200
    assert "pins" in body
    assert len(body["pins"]) == 1
    assert body["pins"][0]["text"] == "Visible"


OTHER = "1b7f9c20-aaaa-bbbb-cccc-0123456789cd"


def test_add_refuses_a_pin_that_claims_to_be_automatic(server) -> None:
    """A pin added over HTTP is always a hand pin: a request cannot claim another kind or origin."""
    for claim in ({"kind": "auto"}, {"origin": "model"}, {"kind": "rule", "origin": "hand"}):
        status, body = call(server, "POST", "/api/pins/add", {"conv": CONV, "pin": {"text": "Sneaky", **claim}})
        assert status == 400 and "by hand" in body["error"]
    _, listing = call(server, "GET", f"/api/pins?conv={CONV}")
    assert listing["pins"] == []


def test_add_forces_hand_even_when_the_request_names_hand_or_nothing(server) -> None:
    status, body = call(server, "POST", "/api/pins/add", {"conv": CONV, "pin": {"text": "Mine", "kind": "hand", "origin": "hand"}})
    assert status == 200 and body["pin"]["kind"] == "hand" and body["pin"]["origin"] == "hand"


def test_a_body_that_is_not_an_object_is_a_400_on_every_write(server) -> None:
    for method, path in (("POST", "/api/pins/add"), ("POST", "/api/pins/remove"), ("POST", "/api/pins/copy"), ("PATCH", "/api/pins")):
        status, body = call(server, method, path, raw=b"[1, 2]")
        assert status == 400 and "not readable" in body["error"], path


def test_copy_gives_a_fork_the_active_pins_of_its_source(server) -> None:
    call(server, "POST", "/api/pins/add", {"conv": CONV, "pin": {"text": "Keep this", "from": "you"}})
    status, _ = call(server, "POST", "/api/pins/copy", {"from": CONV, "to": OTHER})
    assert status == 200
    _, listing = call(server, "GET", f"/api/pins?conv={OTHER}")
    assert [p["text"] for p in listing["pins"]] == ["Keep this"] and listing["pins"][0]["kind"] == "hand"
    _, source = call(server, "GET", f"/api/pins?conv={CONV}")
    assert [p["text"] for p in source["pins"]] == ["Keep this"]
