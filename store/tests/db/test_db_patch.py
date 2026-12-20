"""C-447: Store.patch changes named fields of a row under the store lock (no read-modify-write in the client)."""

import threading

import pytest

from chatstore.db import Store
from chatstore.db_patch import ExpectFailed, Op, merge, validate


def op(row_id: str = "a", **parts: object) -> Op:
    return validate("messages", {"patches": [{"id": row_id, **parts}]})[0]


def test_merge_set_unset_append_remove_in_that_order():
    doc = {"id": "a", "name": "x", "pinned": True, "children": ["1", "2"]}
    out = merge(doc, op(set={"name": "y"}, unset=["pinned"], append={"children": ["2", "3", "3"]}, remove={"children": ["1"]}))
    assert out == {"id": "a", "name": "y", "children": ["2", "3"]}
    assert doc["children"] == ["1", "2"]  # the input is not changed


def test_append_creates_a_missing_list_and_keeps_order():
    assert merge({"id": "a"}, op(append={"children": ["b", "a2"]}))["children"] == ["b", "a2"]


def test_append_on_a_stored_non_list_is_refused():
    with pytest.raises(ValueError):
        merge({"id": "a", "children": "oops"}, op(append={"children": ["1"]}))


@pytest.mark.parametrize("body", [
    {}, {"patches": []}, {"patches": "x"}, {"patches": [{}]}, {"patches": [{"id": 3}]},
    {"patches": [{"id": "a", "set": {"x": 1}, "unset": ["x"]}]},
    {"patches": [{"id": "a", "set": {"id": "b"}}]}, {"patches": [{"id": "a", "unset": ["id"]}]},
    {"patches": [{"id": "a", "set": {"convId": "c"}}]}, {"patches": [{"id": "a", "unset": ["convId"]}]},
    {"patches": [{"id": "a", "append": {"children": "no"}}]}, {"patches": [{"id": "a", "append": {"children": [1]}}]},
    {"patches": [{"id": "a", "unset": "x"}]}, {"patches": [{"id": "a", "wat": 1}]},
    {"patches": [{"id": "a"}] * 501},
])
def test_bad_shapes_are_refused(body):
    with pytest.raises(ValueError):
        validate("messages", body)


@pytest.mark.parametrize("part", [{"set": {"workspaceId": "w"}}, {"unset": ["workspaceId"]}, {"set": {"cwd": "/x"}}, {"unset": ["cwd"]}])
def test_workspace_and_cwd_of_a_conversation_never_go_through_patch(part):
    with pytest.raises(ValueError):
        validate("conversations", {"patches": [{"id": "a", **part}]})


def test_a_message_may_carry_a_workspace_field_but_a_chat_may_not_change_convid_of_a_message():
    validate("messages", {"patches": [{"id": "a", "set": {"workspaceId": "w"}}]})  # only conversations guard it


def test_patch_updates_stored_row_and_returns_docs():
    s = Store(":memory:")
    s.put("messages", [{"id": "p", "convId": "c", "children": []}])
    patched = s.patch("messages", [op("p", append={"children": ["k"]}), op("missing", set={"x": 1})])
    assert patched == [{"id": "p", "convId": "c", "children": ["k"]}, None]
    assert s.get_many("messages", ["p", "missing"]) == [{"id": "p", "convId": "c", "children": ["k"]}, None]


def test_missing_row_is_never_created():
    s = Store(":memory:")
    assert s.patch("conversations", [op("ghost", set={"name": "n"})]) == [None]
    assert s.get_many("conversations", ["ghost"]) == [None]


def test_append_is_idempotent_across_retries():
    s = Store(":memory:")
    s.put("messages", [{"id": "p", "children": []}])
    for _ in range(3):
        s.patch("messages", [op("p", append={"children": ["k"]})])
    assert s.get_many("messages", ["p"])[0]["children"] == ["k"]


def test_expect_mismatch_rolls_the_whole_batch_back():
    s = Store(":memory:")
    s.put("conversations", [{"id": "a", "currNode": "1"}, {"id": "b", "currNode": "1"}])
    with pytest.raises(ExpectFailed) as failed:
        s.patch("conversations", [op("a", set={"currNode": "2"}), op("b", set={"currNode": "9"}, expect={"currNode": "WRONG"})])
    assert failed.value.index == 1 and failed.value.current == {"currNode": "1"}
    assert [d["currNode"] for d in s.get_many("conversations", ["a", "b"])] == ["1", "1"]  # the first op did not stay


def test_expect_absent_field_equals_null():
    s = Store(":memory:")
    s.put("conversations", [{"id": "a"}])
    assert s.patch("conversations", [op("a", set={"currNode": "1"}, expect={"currNode": None})])[0]["currNode"] == "1"


def test_patch_on_unknown_table_is_refused():
    with pytest.raises(ValueError):
        Store(":memory:").patch("secrets", [])


def test_fts_still_finds_a_message_after_a_children_patch_and_follows_a_content_set():
    s = Store(":memory:")
    s.put("messages", [{"id": "m", "convId": "c", "timestamp": 1, "role": "user", "content": "pelican", "parent": None, "children": []}])
    s.patch("messages", [op("m", append={"children": ["n"]})])
    assert s.search_messages("pelican")["items"]
    s.patch("messages", [op("m", set={"content": "heron"})])
    assert s.search_messages("heron")["items"] and not s.search_messages("pelican")["items"]


class _Rules:
    """Stands in for the workspace rules: counts calls, keeps workspaceId."""

    def __init__(self) -> None:
        self.prepared = 0

    def prepare(self, docs, stored):
        self.prepared += 1
        return [{**d, "workspaceId": stored.get(d["id"], {}).get("workspaceId", "w")} for d in docs]

    def changed(self, ids):
        pass

    def discard(self):
        pass


def test_workspace_id_is_unchanged_after_a_patch_on_a_ruled_store():
    s = Store(":memory:")
    s.bind_rules(_Rules())
    s.put("conversations", [{"id": "a", "name": "n"}])
    s.patch("conversations", [op("a", set={"name": "m"})])
    assert s.get_many("conversations", ["a"])[0] == {"id": "a", "name": "m", "workspaceId": "w"}


def test_patch_and_put_at_the_same_time_on_conversations_do_not_deadlock():
    s = Store(":memory:")
    s.bind_rules(_Rules())
    s.put("conversations", [{"id": "a", "n": 0}])
    errors: list[BaseException] = []

    def patcher():
        try:
            for i in range(200):
                s.patch("conversations", [op("a", set={"n": i})])
        except BaseException as error:  # noqa: BLE001
            errors.append(error)

    def putter():
        try:
            for i in range(200):
                s.put("conversations", [{"id": "a", "n": i}])
        except BaseException as error:  # noqa: BLE001
            errors.append(error)

    threads = [threading.Thread(target=f, daemon=True) for f in (patcher, putter, patcher, putter)]
    for t in threads:
        t.start()
    for t in threads:
        t.join(20)
    assert not any(t.is_alive() for t in threads), "deadlock between patch and put"
    assert errors == []
