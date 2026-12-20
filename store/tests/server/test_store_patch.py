"""C-447: POST /api/<table>/patch over HTTP, the read channel, and the lost-child race that whole-row get+put cannot avoid."""

import json
import threading
import urllib.error
import urllib.request
from contextlib import contextmanager

from chatstore.db import Store
from chatstore.server import make_server


def call(url: str, body: object, headers: dict[str, str] | None = None):
    request = urllib.request.Request(url, json.dumps(body).encode(), {"content-type": "application/json", **(headers or {})})
    try:
        with urllib.request.urlopen(request) as r:
            return r.status, json.load(r)
    except urllib.error.HTTPError as e:
        return e.code, json.load(e)


@contextmanager
def serving(store: Store | None = None):
    server = make_server(store or Store(":memory:"), allowed_origins=set())
    threading.Thread(target=server.serve_forever, daemon=True).start()
    try:
        yield f"http://127.0.0.1:{server.server_port}/api"
    finally:
        server.shutdown()
        server.server_close()


def parent_row(i: str = "P") -> dict:
    return {"id": i, "convId": "c", "timestamp": 1, "role": "user", "content": "hi", "parent": None, "children": []}


def append_child(base: str, parent: str, child: str) -> None:
    status, _ = call(f"{base}/messages/patch", {"patches": [{"id": parent, "append": {"children": [child]}}]})
    assert status == 200


def test_patch_route_returns_patched_and_docs():
    with serving() as base:
        call(f"{base}/messages/put", {"docs": [parent_row()]})
        status, out = call(f"{base}/messages/patch", {"patches": [{"id": "P", "append": {"children": ["k"]}}, {"id": "nope", "set": {"x": 1}}]})
        assert status == 200
        assert out["patched"] == [1, 0] and out["docs"][0]["children"] == ["k"] and out["docs"][1] is None
        assert call(f"{base}/messages/get", {"ids": ["P", "nope"]})[1][0]["children"] == ["k"]


def test_expect_mismatch_is_409_with_the_current_values_and_nothing_stays():
    with serving() as base:
        call(f"{base}/conversations/put", {"docs": [{"id": "a", "currNode": "1"}, {"id": "b", "currNode": "1"}]})
        status, out = call(f"{base}/conversations/patch", {"patches": [
            {"id": "a", "set": {"currNode": "2"}}, {"id": "b", "set": {"currNode": "9"}, "expect": {"currNode": "x"}}]})
        assert status == 409 and out["index"] == 1 and out["current"] == {"currNode": "1"} and out["error"]
        assert [d["currNode"] for d in call(f"{base}/conversations/get", {"ids": ["a", "b"]})[1]] == ["1", "1"]


def test_bad_bodies_and_refused_fields_are_400_and_old_actions_still_work():
    with serving() as base:
        call(f"{base}/conversations/put", {"docs": [{"id": "a", "workspaceId": "w"}]})
        for body in ({}, {"patches": []}, {"patches": [{"id": "a", "set": {"workspaceId": "x"}}]}, {"patches": [{"id": "a", "unset": ["cwd"]}]}):
            assert call(f"{base}/conversations/patch", body)[0] == 400
        assert call(f"{base}/conversations/get", {"ids": ["a"]})[1][0] == {"id": "a", "workspaceId": "w"}
        assert call(f"{base}/conversations/nonsense", {})[0] == 404
        assert call(f"{base}/secrets/patch", {"patches": [{"id": "a", "set": {"x": 1}}]})[0] == 400


def test_the_read_channel_may_not_patch():
    with serving() as base:
        call(f"{base}/messages/put", {"docs": [parent_row()]})
        status, _ = call(f"{base}/messages/patch", {"patches": [{"id": "P", "set": {"content": "changed"}}]}, {"x-margin-access": "read"})
        assert status == 403
        assert call(f"{base}/messages/get", {"ids": ["P"]})[1][0]["content"] == "hi"
        assert call(f"{base}/messages/get", {"ids": ["P"]}, {"x-margin-access": "read"})[0] == 200  # reads still pass


def test_two_writers_appending_children_keep_every_child():
    rounds = 50
    with serving() as base:
        call(f"{base}/messages/put", {"docs": [parent_row()]})
        barrier = threading.Barrier(2)
        errors: list[BaseException] = []

        def writer(name: str) -> None:
            try:
                for n in range(rounds):
                    barrier.wait(10)  # both writers start each round together
                    append_child(base, "P", f"{name}{n}")
            except BaseException as error:  # noqa: BLE001
                errors.append(error)
                barrier.abort()

        threads = [threading.Thread(target=writer, args=(name,)) for name in "ab"]
        for t in threads:
            t.start()
        for t in threads:
            t.join(60)
        assert errors == []
        children = call(f"{base}/messages/get", {"ids": ["P"]})[1][0]["children"]
        assert len(children) == 2 * rounds and len(set(children)) == 2 * rounds


def test_a_deleted_row_stays_deleted_when_a_patch_arrives_late():
    with serving() as base:
        call(f"{base}/messages/put", {"docs": [parent_row()]})
        call(f"{base}/messages/delete", {"ids": ["P"]})
        status, out = call(f"{base}/messages/patch", {"patches": [{"id": "P", "append": {"children": ["k"]}}]})
        assert status == 200 and out["patched"] == [0]
        assert call(f"{base}/messages/get", {"ids": ["P"]})[1] == [None]


def test_nan_and_infinity_in_a_patch_body_are_400():
    with serving() as base:
        call(f"{base}/messages/put", {"docs": [parent_row()]})
        for text in ('{"patches":[{"id":"P","set":{"x":NaN}}]}', '{"patches":[{"id":"P","expect":{"x":Infinity}}]}'):
            request = urllib.request.Request(f"{base}/messages/patch", text.encode(), {"content-type": "application/json"})
            try:
                urllib.request.urlopen(request)
                raise AssertionError("accepted")
            except urllib.error.HTTPError as e:
                assert e.code == 400
        assert "x" not in call(f"{base}/messages/get", {"ids": ["P"]})[1][0]
