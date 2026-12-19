"""C-107: store bulk count — count messages for many conversations in one query."""

import json
import threading
import urllib.error
import urllib.request
from pathlib import Path

import pytest

from chatstore.db import Store
from chatstore.server import make_server


def msg(i: str, conv: str, ts: int) -> dict:
    return {"id": i, "convId": conv, "timestamp": ts, "role": "user", "content": f"m{i}", "parent": None, "children": []}


# --- Unit tests on Store.count_messages_bulk ---


def test_three_chats_with_different_message_counts():
    s = Store(":memory:")
    # chat "empty" has 0 messages, "two" has 2, "five" has 5
    s.put("messages", [
        msg("m1", "two", 1),
        msg("m2", "two", 2),
        msg("m3", "five", 3),
        msg("m4", "five", 4),
        msg("m5", "five", 5),
        msg("m6", "five", 6),
        msg("m7", "five", 7),
    ])
    result = s.count_messages_bulk(["empty", "two", "five"])
    assert result == {"empty": 0, "two": 2, "five": 5}


def test_empty_list_returns_empty_dict():
    s = Store(":memory:")
    assert s.count_messages_bulk([]) == {}


def test_501_ids_raises_value_error():
    s = Store(":memory:")
    ids = [f"c{i}" for i in range(501)]
    with pytest.raises(ValueError):
        s.count_messages_bulk(ids)


def test_unknown_id_gets_zero():
    """Unknown conversation ids are present in the result with value 0."""
    s = Store(":memory:")
    s.put("messages", [msg("m1", "real", 1)])
    result = s.count_messages_bulk(["real", "nonexistent"])
    assert result == {"real": 1, "nonexistent": 0}


def test_exactly_500_ids_is_allowed():
    s = Store(":memory:")
    ids = [f"c{i}" for i in range(500)]
    result = s.count_messages_bulk(ids)
    assert len(result) == 500
    assert all(v == 0 for v in result.values())


# --- Server-level tests ---


@pytest.fixture
def server(tmp_path: Path):
    store = Store(":memory:")
    srv = make_server(store, port=0, allowed_origins={"http://app.local"}, tree_background=False)
    threading.Thread(target=srv.serve_forever, daemon=True).start()
    yield srv, store
    srv.shutdown()


def post(server, path: str, body: object, headers: dict[str, str] | None = None) -> tuple[int, dict]:
    sent = {"content-type": "application/json", **(headers or {})}
    data = json.dumps(body).encode()
    req = urllib.request.Request(f"http://127.0.0.1:{server.server_port}{path}", data=data, headers=sent)
    try:
        with urllib.request.urlopen(req) as r:
            return r.status, json.load(r)
    except urllib.error.HTTPError as error:
        return error.code, json.load(error)


def test_server_count_messages_route(server):
    srv, store = server
    store.put("messages", [msg("m1", "a", 1), msg("m2", "a", 2), msg("m3", "b", 3)])
    status, body = post(srv, "/api/messages/count-messages", {"ids": ["a", "b", "c"]})
    assert status == 200
    assert body == {"counts": {"a": 2, "b": 1, "c": 0}}


def test_server_count_messages_read_channel_gets_403(server):
    srv, store = server
    store.put("messages", [msg("m1", "a", 1)])
    status, body = post(srv, "/api/messages/count-messages", {"ids": ["a"]}, {"x-margin-access": "read"})
    assert status == 403
    assert "read-only" in body["error"]


def test_server_count_messages_501_ids_gets_400(server):
    srv, store = server
    ids = [f"c{i}" for i in range(501)]
    status, body = post(srv, "/api/messages/count-messages", {"ids": ids})
    assert status == 400


def test_server_count_messages_bad_body_gets_400(server):
    srv, store = server
    # ids is not a list of strings
    status, body = post(srv, "/api/messages/count-messages", {"ids": "not-a-list"})
    assert status == 400
    status, body = post(srv, "/api/messages/count-messages", {"ids": [1, 2, 3]})
    assert status == 400
    status, body = post(srv, "/api/messages/count-messages", {})
    assert status == 400