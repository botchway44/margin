"""A long chat is read a page at a time along its current branch: newest page first, older pages by cursor."""

import json
import threading
import urllib.error
import urllib.request

import pytest

from chatstore.chat_path import PathError, path_page
from chatstore.db import Store
from chatstore.pager import encode_cursor
from chatstore.server import make_server


def msg(i: int, parent: str | None, conv: str = "c1", role: str = "user", kind: str | None = None, ts: int | None = None) -> dict:
    return {"id": f"m{i:06d}", "convId": conv, "parent": parent, "children": [], "role": role, "type": kind or role,
            "content": f"text {i}", "timestamp": i if ts is None else ts}


def chain(store: Store, count: int, conv: str = "c1", system: bool = False) -> list[str]:
    """root -> [system] -> m1 -> m2 ... a straight chat; the chat's currNode is the last message."""
    rows = [{**msg(0, None, conv, "system", "root"), "id": "root"}]
    last = "root"
    if system:
        rows.append({**msg(1, "root", conv, "system"), "id": "sys"})
        rows[0]["children"] = ["sys"]
        last = "sys"
    ids = []
    for i in range(10, 10 + count):
        row = msg(i, last, conv, "user" if i % 2 == 0 else "assistant")
        next(r for r in rows if r["id"] == last)["children"].append(row["id"])
        rows.append(row)
        ids.append(row["id"])
        last = row["id"]
    store.put("messages", rows)
    store.put("conversations", [{"id": conv, "name": "n", "lastModified": 1, "currNode": last}])
    return ids


def walk(store: Store, limit: int, conv: str = "c1") -> list[str]:
    seen: list[str] = []
    cursor = None
    while True:
        page = path_page(store, conv, limit, cursor)
        seen = [m["id"] for m in page["items"]] + seen  # each page is older than the last
        if not page["hasMore"]:
            assert page["nextCursor"] is None
            return seen
        cursor = page["nextCursor"]


def test_newest_page_is_the_end_of_the_path_oldest_first():
    s = Store(":memory:")
    ids = chain(s, 5000)
    page = path_page(s, "c1", 50, None)
    assert [m["id"] for m in page["items"]] == ids[-50:]
    assert page["hasMore"] and page["nextCursor"] and page["leaf"] == ids[-1]


def test_cursor_walk_reaches_the_start_exactly_once():
    s = Store(":memory:")
    ids = chain(s, 2333)
    got = walk(s, 200)
    assert got == ids and len(set(got)) == len(ids)


def test_a_new_message_at_the_leaf_does_not_move_the_cursor():
    s = Store(":memory:")
    ids = chain(s, 120)
    first = path_page(s, "c1", 50, None)
    tail = s.get_many("messages", [ids[-1]])[0]
    new = msg(9999, ids[-1])
    tail["children"].append(new["id"])
    s.put("messages", [tail, new])
    s.put("conversations", [{"id": "c1", "name": "n", "lastModified": 2, "currNode": new["id"]}])
    seen = [m["id"] for m in first["items"]]
    cursor = first["nextCursor"]
    while cursor:
        page = path_page(s, "c1", 50, cursor)
        seen = [m["id"] for m in page["items"]] + seen
        cursor = page["nextCursor"]
    assert seen == ids and len(seen) == len(set(seen))


def test_a_page_reads_about_a_page_of_rows_not_the_chat():
    s = Store(":memory:")
    chain(s, 20000)
    page = path_page(s, "c1", 50, None)
    assert len(page["items"]) == 50
    assert page["rowsRead"] <= 60  # 50 messages, the conversation, the parent, and a few more; never 20,000


def test_branches_follow_the_current_path_and_name_their_siblings():
    s = Store(":memory:")
    ids = chain(s, 6)  # m10..m15
    # a second answer to m11, and a branch under it that is NOT the current path
    parent = s.get_many("messages", [ids[1]])[0]
    other = msg(500, ids[1], role="assistant")
    other["children"] = ["m000501"]
    leaf_other = msg(501, "m000500", role="user")
    parent["children"].append(other["id"])
    s.put("messages", [parent, other, leaf_other])
    page = path_page(s, "c1", 50, None)
    assert [m["id"] for m in page["items"]] == ids  # the current branch only
    info = page["siblings"][ids[2]]
    assert info["total"] == 2 and info["currentIndex"] == 0
    assert info["siblingIds"] == [ids[-1], "m000501"]  # each sibling's LEAF, so navigating lands at the end of that branch
    assert ids[0] not in page["siblings"]


def test_switching_branch_changes_the_path():
    s = Store(":memory:")
    ids = chain(s, 4)
    parent = s.get_many("messages", [ids[0]])[0]
    alt = msg(700, ids[0], role="assistant")
    parent["children"].append(alt["id"])
    s.put("messages", [parent, alt])
    s.put("conversations", [{"id": "c1", "name": "n", "lastModified": 3, "currNode": alt["id"]}])
    assert [m["id"] for m in path_page(s, "c1", 50, None)["items"]] == [ids[0], alt["id"]]


def test_without_a_current_node_the_newest_message_is_the_leaf():
    s = Store(":memory:")
    ids = chain(s, 30)
    s.put("conversations", [{"id": "c1", "name": "n", "lastModified": 1}])
    assert path_page(s, "c1", 10, None)["items"][-1]["id"] == ids[-1]


def test_system_prompt_comes_with_the_first_page_only_and_the_root_never():
    s = Store(":memory:")
    chain(s, 300, system=True)
    first = path_page(s, "c1", 50, None)
    assert first["system"]["id"] == "sys"
    assert "root" not in [m["id"] for m in first["items"]]
    assert path_page(s, "c1", 50, first["nextCursor"])["system"] is None
    assert walk(s, 100)[0] == "sys"


def test_through_keeps_reading_until_the_message_is_in():
    s = Store(":memory:")
    ids = chain(s, 400)
    page = path_page(s, "c1", 50, None, through=ids[100])
    assert page["items"][0]["id"] <= ids[100] and ids[100] in [m["id"] for m in page["items"]]
    assert page["items"][-1]["id"] == ids[-1]
    with pytest.raises(PathError) as err:
        path_page(s, "c1", 50, None, through="nowhere")
    assert err.value.status == 400


def test_bad_cursor_other_chat_and_missing_chat():
    s = Store(":memory:")
    chain(s, 10, "c1")
    chain(s, 10, "c2")
    other = path_page(s, "c2", 5, None)["nextCursor"]
    for bad in ("!!!", encode_cursor(["nope"]), other):
        with pytest.raises(PathError) as err:
            path_page(s, "c1", 5, bad)
        assert err.value.status == 400
    with pytest.raises(PathError) as err:
        path_page(s, "ghost", 5, None)
    assert err.value.status == 404
    with pytest.raises(PathError) as err:
        path_page(s, "c1", 0, None)
    assert err.value.status == 400


def test_limit_is_cut_to_the_maximum():
    s = Store(":memory:")
    chain(s, 500)
    assert len(path_page(s, "c1", 100000, None)["items"]) == 200


def test_over_http():
    s = Store(":memory:")
    ids = chain(s, 120)
    server = make_server(s, 0, {"http://127.0.0.1:8123"})
    threading.Thread(target=server.serve_forever, daemon=True).start()
    base = f"http://127.0.0.1:{server.server_port}"

    def get(path: str):
        try:
            with urllib.request.urlopen(base + path) as r:
                return r.status, json.load(r)
        except urllib.error.HTTPError as e:
            return e.code, json.load(e)

    try:
        status, page = get("/api/conversations/c1/messages?limit=50")
        assert status == 200 and [m["id"] for m in page["items"]] == ids[-50:] and "rowsRead" not in page
        status, older = get(f"/api/conversations/c1/messages?limit=50&cursor={page['nextCursor']}")
        assert status == 200 and older["items"][-1]["id"] == ids[-51]
        assert get("/api/conversations/c1/messages?limit=50&cursor=%21%21")[0] == 400
        assert get("/api/conversations/ghost/messages")[0] == 404
        assert get("/api/conversations/c1/messages?limit=0")[0] == 400
    finally:
        server.shutdown()


def test_a_system_prompt_right_above_the_page_does_not_make_a_page_of_its_own():
    s = Store(":memory:")
    ids = chain(s, 50, system=True)  # exactly one page of messages, then the prompt
    page = path_page(s, "c1", 50, None)
    assert [m["id"] for m in page["items"]] == ["sys", *ids]
    assert page["hasMore"] is False and page["nextCursor"] is None
