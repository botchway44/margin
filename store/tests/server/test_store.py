import json
import threading
import urllib.error
import urllib.request
from pathlib import Path

import pytest

from chatstore.db import Conflict, Store
from chatstore.server import make_server


def msg(i: str, conv: str, ts: int) -> dict:
    return {"id": i, "convId": conv, "timestamp": ts, "role": "user", "content": f"m{i}", "parent": None, "children": []}


def test_put_get_and_add_conflict():
    s = Store(":memory:")
    s.put("conversations", [{"id": "a", "name": "A", "lastModified": 1}])
    assert s.get_many("conversations", ["a", "zzz"]) == [{"id": "a", "name": "A", "lastModified": 1}, None]
    with pytest.raises(Conflict):
        s.add("conversations", [{"id": "a", "name": "again", "lastModified": 2}])
    assert s.get_many("conversations", ["a"])[0]["name"] == "A"  # untouched


def test_add_is_all_or_nothing():
    s = Store(":memory:")
    s.put("messages", [msg("1", "c", 1)])
    with pytest.raises(Conflict):
        s.add("messages", [msg("2", "c", 2), msg("1", "c", 3)])
    assert s.get_many("messages", ["2"]) == [None]


def test_queries_sort_and_delete_where():
    s = Store(":memory:")
    s.put("messages", [msg("3", "c1", 30), msg("1", "c1", 10), msg("2", "c2", 20)])
    assert [m["id"] for m in s.query("messages", "convId", "eq", "c1", sort="timestamp")] == ["1", "3"]
    assert {m["id"] for m in s.query("messages", "convId", "in", ["c1", "c2"])} == {"1", "2", "3"}
    assert [m["id"] for m in s.query("messages", "timestamp", "gte", 20, sort="timestamp")] == ["2", "3"]
    assert s.delete_where("messages", "convId", "in", ["c1"]) == 2
    assert [m["id"] for m in s.all("messages")] == ["2"]


def test_range_queries_include_the_lower_bound_and_exclude_the_upper_by_default():
    s = Store(":memory:")
    s.put("messages", [msg("1", "c", 10), msg("2", "c", 20), msg("3", "c", 30)])
    between = {"from": 10, "to": 30, "includeFrom": True, "includeTo": False}
    assert [m["id"] for m in s.query("messages", "timestamp", "between", between, sort="timestamp")] == ["1", "2"]
    assert [m["id"] for m in s.query("messages", "timestamp", "lt", 20)] == ["1"]


def test_all_orders_newest_first():
    s = Store(":memory:")
    s.put("conversations", [{"id": "a", "lastModified": 1}, {"id": "b", "lastModified": 3}, {"id": "c", "lastModified": 2}])
    assert [c["id"] for c in s.all("conversations", "lastModified", descending=True)] == ["b", "c", "a"]


def test_unknown_tables_and_fields_are_rejected():
    s = Store(":memory:")
    with pytest.raises(ValueError):
        s.all("secrets")
    with pytest.raises(ValueError):
        s.query("messages", "content'); DROP TABLE docs;--", "eq", "x")


def test_data_survives_reopening(tmp_path: Path):
    path = str(tmp_path / "c.db")
    a = Store(path)
    a.put("conversations", [{"id": "keep", "name": "me", "lastModified": 1}])
    a.close()
    assert Store(path).get_many("conversations", ["keep"])[0]["name"] == "me"


def call(url: str, body: object | None = None, origin: str | None = None):
    headers = {"content-type": "application/json", **({"Origin": origin} if origin else {})}
    request = urllib.request.Request(url, json.dumps(body).encode() if body is not None else None, headers)
    try:
        with urllib.request.urlopen(request) as r:
            return r.status, json.load(r), r.headers
    except urllib.error.HTTPError as e:
        return e.code, json.load(e), e.headers


def test_http_round_trip_conflict_and_cors():
    server = make_server(Store(":memory:"), allowed_origins={"http://127.0.0.1:8123"})
    threading.Thread(target=server.serve_forever, daemon=True).start()
    base = f"http://127.0.0.1:{server.server_port}/api"
    try:
        assert call(f"{base}/messages/put", {"docs": [msg("1", "c", 5)]})[0] == 200
        status, rows, _ = call(f"{base}/messages/query", {"field": "convId", "op": "eq", "value": "c"})
        assert status == 200 and rows[0]["id"] == "1"
        assert call(f"{base}/messages/add", {"docs": [msg("1", "c", 5)]})[0] == 409
        assert call(f"{base}/messages/query", {"field": "nope", "op": "eq", "value": 1})[0] == 400
        plain = urllib.request.Request(f"{base}/messages/delete", b'{"ids":["1"]}', {"content-type": "text/plain"})
        with pytest.raises(urllib.error.HTTPError) as refused:
            urllib.request.urlopen(plain)
        assert refused.value.code == 415
        assert call(f"{base}/messages/get", {"ids": ["1"]})[1][0]["id"] == "1"  # still there
        _, _, ok = call(f"{base}/messages", origin="http://127.0.0.1:8123")
        assert ok["Access-Control-Allow-Origin"] == "http://127.0.0.1:8123"
        _, _, other = call(f"{base}/messages", origin="http://evil.example")
        assert other["Access-Control-Allow-Origin"] is None
    finally:
        server.shutdown()


def test_reads_and_writes_at_the_same_time_do_not_break_the_store():
    """The server answers each request on its own thread. A UI window plus a test script polling
    gave 'bad parameter or other API misuse' because reads shared the connection without the lock."""
    import threading

    from chatstore.db import Store

    store = Store(":memory:")
    ids = [f"m{i}" for i in range(300)]
    store.put("messages", [{"id": i, "convId": "c", "timestamp": n} for n, i in enumerate(ids)])
    errors: list[BaseException] = []
    stop = threading.Event()

    def guarded(fn):
        def run():
            try:
                while not stop.is_set():
                    fn()
            except BaseException as error:  # noqa: BLE001
                errors.append(error)
                stop.set()

        return run

    workers = [
        guarded(lambda: store.all("messages")),
        guarded(lambda: store.get_many("messages", ids)),
        guarded(lambda: store.query("messages", "convId", "eq", "c", "timestamp")),
        guarded(lambda: store.put("messages", [{"id": "w", "convId": "c", "timestamp": 1}])),
        guarded(lambda: store.delete_where("messages", "id", "eq", "nothing")),
    ]
    threads = [threading.Thread(target=w) for w in workers * 2]
    for t in threads:
        t.start()
    threading.Event().wait(3)
    stop.set()
    for t in threads:
        t.join()
    assert errors == []


def test_a_request_addressed_to_another_name_is_refused_even_though_it_reached_this_server():
    """DNS rebinding: a page on evil.example whose name now points at 127.0.0.1 sends Host: evil.example."""
    import http.client

    server = make_server(Store(":memory:"), 0, None)
    port = server.server_port
    threading.Thread(target=server.serve_forever, daemon=True).start()
    try:
        for host, status in ((f"127.0.0.1:{port}", 200), (f"localhost:{port}", 200), (f"evil.example:{port}", 403), ("192.168.1.5", 403), ("", 403)):
            conn = http.client.HTTPConnection("127.0.0.1", port)
            conn.putrequest("GET", "/health", skip_host=True)
            if host:
                conn.putheader("Host", host)
            conn.endheaders()
            assert conn.getresponse().status == status, host
    finally:
        server.shutdown()
