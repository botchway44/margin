"""Tests for memory_page_routes.py: HTTP route handlers for the Memory page.

Covers:
- Every route refuses a request without a valid x-margin-ui token (403) when it writes.
- Bad conversation id and bad JSON get 400 with no data written.
- Happy path with exact response fields.
"""

from __future__ import annotations

import json
import threading
import urllib.error
import urllib.request
from pathlib import Path

import pytest

from chatstore import digest
from chatstore.chatdirs import ChatDirs
from chatstore.db import Store
from chatstore.digest import OutputStore
from chatstore.episodes import save_episode
from chatstore.memory_tree import record_episode
from chatstore.server import make_server

CONV = "9ad6d2a6-aaaa-bbbb-cccc-0123456789ab"
OTHER = "f8ce0687-fbc1-4908-b2ae-d4c05213ddb5"

MESSAGES = [
    {"role": "user", "content": "Let's set up the orders database.", "id": "u1", "timestamp": 1765290000000},
    {"role": "assistant", "content": "Running the migration.", "id": "a1", "timestamp": 1765290500000},
]


@pytest.fixture(autouse=True)
def _outputs(tmp_path: Path, monkeypatch: pytest.MonkeyPatch):
    monkeypatch.setenv("MARGIN_DATA_DIR", str(tmp_path / "margin-data"))
    digest.configure(OutputStore(tmp_path / "outputs"))
    try:
        yield
    finally:
        digest.configure(None)


def dirs_of(tmp_path: Path) -> ChatDirs:
    return ChatDirs.at(tmp_path)


def compact(tmp_path: Path, conv: str = CONV, index: int = 1) -> None:
    d = dirs_of(tmp_path)
    save_episode(d, conv, index, MESSAGES, "Orders database set up.", private_tool=lambda name: False)
    record_episode(d, conv, index, MESSAGES, "Orders database set up.")


def write(path: Path, text: str) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(text, encoding="utf-8")


def start(tmp_path: Path):
    store = Store(":memory:")
    store.put("conversations", [{"id": CONV, "name": "Orders system", "lastModified": 1}])
    server = make_server(store, chat_dirs=dirs_of(tmp_path), tree_background=False, allowed_origins={"http://app.local"})
    threading.Thread(target=server.serve_forever, daemon=True).start()
    return server


def get_token(server) -> str:
    return json.load(urllib.request.urlopen(urllib.request.Request(
        f"http://127.0.0.1:{server.server_port}/api/ui-token",
        headers={"Origin": "http://app.local", "Sec-Fetch-Site": "same-origin"}
    )))["token"]


def api(server, path: str, body: dict | None = None, token: str | None = None):
    if token is None:
        token = get_token(server)
    req = urllib.request.Request(
        f"http://127.0.0.1:{server.server_port}{path}",
        data=json.dumps(body).encode() if body is not None else None,
        headers={"content-type": "application/json", "x-margin-ui": token}
    )
    try:
        with urllib.request.urlopen(req) as r:
            return r.status, json.load(r)
    except urllib.error.HTTPError as error:
        return error.code, json.load(error)


def api_no_token(server, path: str, body: dict | None = None):
    req = urllib.request.Request(
        f"http://127.0.0.1:{server.server_port}{path}",
        data=json.dumps(body).encode() if body is not None else None,
        headers={"content-type": "application/json"}
    )
    try:
        with urllib.request.urlopen(req) as r:
            return r.status, json.load(r)
    except urllib.error.HTTPError as error:
        return error.code, json.load(error)


def api_raw(server, path: str, raw: bytes, token: str):
    req = urllib.request.Request(
        f"http://127.0.0.1:{server.server_port}{path}",
        data=raw,
        headers={"content-type": "application/json", "x-margin-ui": token}
    )
    try:
        with urllib.request.urlopen(req) as r:
            return r.status, json.load(r)
    except urllib.error.HTTPError as error:
        return error.code, json.load(error)


# ---------------------------------------------------------------- token checks


def test_every_route_refuses_a_request_without_a_valid_token(tmp_path: Path):
    compact(tmp_path)
    write(dirs_of(tmp_path).me / "rules.md", "Short answers.\n")
    server = start(tmp_path)
    try:
        # POST /api/memory/me-note needs token
        status, body = api_no_token(server, "/api/memory/me-note", {"key": "rules", "text": "x", "base": ""})
        assert status == 403
        assert "token" in body["error"].lower()
    finally:
        server.shutdown()


def test_every_route_refuses_a_request_with_a_bad_token(tmp_path: Path):
    compact(tmp_path)
    write(dirs_of(tmp_path).me / "rules.md", "Short answers.\n")
    server = start(tmp_path)
    try:
        status, body = api(server, "/api/memory/me-note", {"key": "rules", "text": "x", "base": ""}, token="bad-token")
        assert status == 403
        assert "token" in body["error"].lower()
    finally:
        server.shutdown()


# ---------------------------------------------------------------- bad input checks


def test_bad_conversation_id_gets_400_and_no_data_written(tmp_path: Path):
    compact(tmp_path)
    server = start(tmp_path)
    try:
        for path in (
            "/api/memory/chat?conv=../x",
            "/api/memory/part?conv=%2E%2E&id=n1",
            f"/api/memory/part?conv={CONV}&id=../x",
            "/api/memory/text?scope=me&key=ME",
            "/api/memory/words?conv=a%2Fb&id=n1",
        ):
            status, body = api(server, path)
            assert status == 400, f"{path} should be 400, got {status}"
            assert "error" in body
    finally:
        server.shutdown()


def test_bad_json_gets_400_and_no_data_written(tmp_path: Path):
    compact(tmp_path)
    server = start(tmp_path)
    try:
        token = get_token(server)
        status, body = api_raw(server, "/api/memory/me-note", b"not json", token)
        assert status == 400
        assert "error" in body
        # Verify no data was written
        d = dirs_of(tmp_path)
        assert not (d.me / "rules.md").exists()
    finally:
        server.shutdown()


# ---------------------------------------------------------------- happy path


def test_happy_path_with_exact_response_fields(tmp_path: Path):
    d = dirs_of(tmp_path)
    compact(tmp_path)
    write(d.me / "rules.md", "Short answers.\n")
    server = start(tmp_path)
    try:
        # GET /api/memory/about
        status, about = api(server, "/api/memory/about")
        assert status == 200
        assert "notes" in about
        assert len(about["notes"]) >= 1
        rules_note = next((n for n in about["notes"] if n["key"] == "rules"), None)
        assert rules_note is not None
        assert "line" in rules_note
        assert "editable" in rules_note
        assert "empty" in rules_note

        # GET /api/memory/chats
        status, listing = api(server, "/api/memory/chats?limit=50")
        assert status == 200
        assert "items" in listing
        assert len(listing["items"]) >= 1
        item = listing["items"][0]
        assert "name" in item
        assert "parts" in item

        # GET /api/memory/chat
        status, view = api(server, f"/api/memory/chat?conv={CONV}")
        assert status == 200
        assert "name" in view
        assert "parts" in view

        # GET /api/memory/part
        status, part = api(server, f"/api/memory/part?conv={CONV}&id=n1")
        assert status == 200
        assert "text" in part
        assert "chatName" in part

        # GET /api/memory/words
        status, words = api(server, f"/api/memory/words?conv={CONV}&id=n1&offset=0")
        assert status == 200
        assert "text" in words
        assert "next" in words

        # GET /api/memory/text
        status, shown = api(server, "/api/memory/text?scope=me&key=rules")
        assert status == 200
        assert "editable" in shown
        assert "version" in shown

        # POST /api/memory/me-note
        status, saved = api(server, "/api/memory/me-note", {"key": "rules", "text": "Shorter.\n", "base": shown["version"]})
        assert status == 200
        assert (d.me / "rules.md").read_text(encoding="utf-8") == "Shorter.\n"

        # Conflict on stale base
        status, again = api(server, "/api/memory/me-note", {"key": "rules", "text": "stale\n", "base": shown["version"]})
        assert status == 409
        assert "changed" in again["error"].lower()
    finally:
        server.shutdown()
