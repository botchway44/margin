"""Pages, not everything: a list is read a page at a time with a cursor that survives inserts and deletes."""

import json
import threading
import time
import urllib.parse
import urllib.request

import pytest

from chatstore.db import MAX_PAGE, Store
from chatstore.pager import BadCursor, decode_cursor, encode_cursor, paginate
from chatstore.schedule import JobBook
from chatstore.server import make_server
from chatstore.updates import Updates


def conv(i: int, **extra: object) -> dict:
    return {"id": f"c{i:05d}", "name": f"Chat {i}", "lastModified": 1000 + i, **extra}


def walk(store: Store, limit: int, **kw: object) -> list[str]:
    ids: list[str] = []
    cursor = None
    while True:
        page = store.page("conversations", "lastModified", True, limit, cursor, **kw)
        ids += [c["id"] for c in page["items"]]
        if not page["hasMore"]:
            assert page["nextCursor"] is None
            return ids
        cursor = page["nextCursor"]


def test_cursor_is_opaque_and_round_trips():
    token = encode_cursor([1005, "c1"])
    assert isinstance(token, str) and "c1" not in token
    assert decode_cursor(token) == [1005, "c1"]
    for bad in ("", "!!!", encode_cursor("x")[:-3]):
        with pytest.raises(BadCursor):
            decode_cursor(bad)


def test_pages_cover_everything_once_newest_first():
    s = Store(":memory:")
    s.put("conversations", [conv(i) for i in range(230)])
    ids = walk(s, 50)
    assert ids == [f"c{i:05d}" for i in range(229, -1, -1)]
    assert len(set(ids)) == 230


def test_ties_on_the_sort_field_do_not_duplicate_or_skip():
    s = Store(":memory:")
    s.put("conversations", [{"id": f"t{i}", "name": "x", "lastModified": 7} for i in range(25)])
    ids = walk(s, 4)
    assert sorted(ids) == sorted(f"t{i}" for i in range(25)) and len(ids) == 25


def test_inserts_and_deletes_between_pages_leave_no_duplicates_or_gaps():
    s = Store(":memory:")
    s.put("conversations", [conv(i) for i in range(100)])
    first = s.page("conversations", "lastModified", True, 30, None)
    s.put("conversations", [conv(500), conv(501)])  # newer: they belong above page one, not in page two
    s.delete("conversations", [first["items"][0]["id"], "c00010"])  # one already shown, one still to come
    seen = [c["id"] for c in first["items"]]
    cursor = first["nextCursor"]
    while cursor:
        page = s.page("conversations", "lastModified", True, 30, cursor)
        seen += [c["id"] for c in page["items"]]
        cursor = page["nextCursor"]
    assert len(seen) == len(set(seen))
    assert "c00500" not in seen
    assert set(seen) == {f"c{i:05d}" for i in range(100)} - {"c00010"}


def test_limit_is_clamped_and_empty_pages_are_valid():
    s = Store(":memory:")
    empty = s.page("conversations", "lastModified", True, 50, None)
    assert empty == {"items": [], "nextCursor": None, "hasMore": False}
    s.put("conversations", [conv(i) for i in range(MAX_PAGE + 40)])
    assert len(s.page("conversations", "lastModified", True, 100000, None)["items"]) == MAX_PAGE
    with pytest.raises(ValueError):
        s.page("conversations", "lastModified", True, 0, None)
    with pytest.raises(ValueError):
        s.page("conversations", "content'; DROP TABLE docs;--", True, 5, None)


def test_only_pinned_grouped_and_name_matches_and_hiding_runs_and_archived():
    s = Store(":memory:")
    s.put(
        "conversations",
        [
            conv(1, pinned=True),
            conv(2, groupId="g1"),
            conv(3, archived=True),
            conv(4, scheduledRun={"job": "j"}),
            conv(5, name="Budget plan 100%"),
            conv(6),
        ],
    )
    assert walk(s, 10, only="pinned") == ["c00001"]
    assert walk(s, 10, only="grouped") == ["c00002"]
    assert "c00003" not in walk(s, 10, archived=False) and "c00003" in walk(s, 10)
    assert "c00004" not in walk(s, 10, runs=False) and "c00004" in walk(s, 10)
    assert walk(s, 10, name_contains="budget plan 100%") == ["c00005"]
    assert walk(s, 10, name_contains="%") == ["c00005"]  # a percent sign is text, not a wildcard


def test_five_thousand_rows_first_page_is_fast_and_small():
    s = Store(":memory:")
    s.put("conversations", [conv(i, summary="x" * 200) for i in range(5000)])
    t = time.perf_counter()
    page = s.page("conversations", "lastModified", True, 50, None)
    assert time.perf_counter() - t < 0.25
    assert len(json.dumps(page)) < 50 * 600
    t = time.perf_counter()
    assert len(walk(s, 200)) == 5000
    assert time.perf_counter() - t < 5


# ---- over HTTP --------------------------------------------------------------------------------

def serve(store: Store, **kw):
    server = make_server(store, 0, {"http://127.0.0.1:8123"}, **kw)
    threading.Thread(target=server.serve_forever, daemon=True).start()
    base = f"http://127.0.0.1:{server.server_port}"

    def get(path: str):
        try:
            with urllib.request.urlopen(base + path) as r:
                return r.status, json.load(r)
        except urllib.error.HTTPError as e:
            return e.code, json.load(e)

    return get, server


def test_http_old_clients_without_limit_still_get_the_plain_list():
    s = Store(":memory:")
    s.put("conversations", [conv(i) for i in range(120)])
    get, server = serve(s)
    try:
        status, body = get("/api/conversations?order=lastModified&desc=1")
        assert status == 200 and isinstance(body, list) and len(body) == 120
        status, page = get("/api/conversations?limit=50")
        assert status == 200 and len(page["items"]) == 50 and page["hasMore"] is True
        status, page2 = get("/api/conversations?limit=50&cursor=" + urllib.parse.quote(page["nextCursor"]))
        assert status == 200 and page2["items"][0]["id"] == "c00069"
        assert get("/api/conversations?limit=50&cursor=garbage")[0] == 400
        assert get("/api/conversations?limit=abc")[0] == 400
        s.put("conversations", [conv(i) for i in range(120, 250)])
        assert len(get("/api/conversations?limit=99999")[1]["items"]) == MAX_PAGE
        assert get("/api/conversations?limit=10&only=pinned")[1]["items"] == []
        assert get("/api/messages?limit=10")[0] == 200  # the same route pages every table
    finally:
        server.shutdown()


# ---- updates and run history --------------------------------------------------------------------

def test_updates_page_newest_first_with_a_cursor(tmp_path):
    clock = iter(range(1, 10_000))
    u = Updates(tmp_path / "u.json", clock=lambda: float(next(clock)))
    made = [u.add("j", "Job", f"T{i}", "b")["id"] for i in range(120)]
    page = u.list(limit=50)
    assert [i["id"] for i in page["items"]] == made[::-1][:50] and page["hasMore"] is True
    seen = [i["id"] for i in page["items"]]
    u.clear([made[60]])  # a delete between pages
    cursor = page["nextCursor"]
    while cursor:
        nxt = u.list(limit=50, cursor=cursor)
        seen += [i["id"] for i in nxt["items"]]
        cursor = nxt["nextCursor"]
    assert len(seen) == len(set(seen)) == 119 and page["unread"] == 120
    assert u.list(limit=1000)["items"][0]["id"] == made[-1]  # no cursor, big limit: still bounded


def test_runs_page_back_through_history(tmp_path):
    book = JobBook(tmp_path)
    for n in range(30):
        book.add_run("job-1", {"id": f"r{n:02d}", "started": 1_700_000_000 + n, "status": "ok", "steps": []})
    first = book.runs_page("job-1", 10, None)
    assert [r["id"] for r in first["runs"]] == [f"r{n:02d}" for n in range(29, 19, -1)] and first["hasMore"]
    second = book.runs_page("job-1", 10, first["nextCursor"])
    assert second["runs"][0]["id"] == "r19"
    third = book.runs_page("job-1", 10, second["nextCursor"])
    assert third["hasMore"] is False and third["nextCursor"] is None and len(third["runs"]) == 10
    with pytest.raises(ValueError):
        book.runs_page("job-1", 10, "!!")


def test_paginate_helper_orders_and_resumes():
    rows = [{"id": str(i), "t": i} for i in range(10)]
    items, nxt = paginate(rows[::-1], lambda r: [r["t"], r["id"]], 4, None)
    assert [r["t"] for r in items] == [9, 8, 7, 6] and nxt
    items, nxt = paginate(rows[::-1], lambda r: [r["t"], r["id"]], 4, nxt)
    assert [r["t"] for r in items] == [5, 4, 3, 2]


def test_a_cursor_whose_sort_value_is_not_a_number_or_text_is_refused():
    import pytest
    from chatstore.pager import BadCursor, encode_cursor, paginate

    rows = [{"t": 3, "id": "a"}, {"t": 2, "id": "b"}]
    for marker in (True, [1], None):
        with pytest.raises(BadCursor):
            paginate(rows, lambda r: [r["t"], r["id"]], 1, encode_cursor([marker, "gone"]))
    page, _ = paginate(rows, lambda r: [r["t"], r["id"]], 1, encode_cursor([2.5, "gone"]))
    assert [r["id"] for r in page] == ["b"]
