"""C-447 review fixes: a failed patch or add must not undo another write's workspace, a rolled-back batch tells nobody,
patch is serialised by the store lock (deterministic race), and `expect` is an exact compare."""

import threading
import time

import pytest

import chatstore.db as db_module
from chatstore.db import Conflict, Store
from chatstore.db_patch import ExpectFailed, validate


class Rules:
    """A counting stand-in for the workspace rules: a new chat gets a workspace; `created` is cleared by `changed`."""

    def __init__(self) -> None:
        self.created: list[str] = []
        self.discarded: list[str] = []
        self.changed_calls: list[list[str] | None] = []

    def prepare(self, docs, stored):
        out = []
        for d in docs:
            d = dict(d)
            if d["id"] not in stored:
                d["workspaceId"] = "W-" + d["id"]
                self.created.append("W-" + d["id"])
            out.append(d)
        return out

    def changed(self, ids):
        self.created = []
        self.changed_calls.append(ids)

    def discard(self):
        made, self.created = self.created, []
        self.discarded += made


class SlowChanged(Store):
    """put releases the writer lock BEFORE `_changed` clears `created`: a slow `_changed` holds that gap open."""

    def _changed(self, table, ids):
        time.sleep(0.4)
        super()._changed(table, ids)


def ops(table: str, *patches: dict):
    return validate(table, {"patches": list(patches)})


def new_chat_in_the_gap(store: Store) -> threading.Thread:
    t = threading.Thread(target=store.put, args=("conversations", [{"id": "new"}]))
    t.start()
    time.sleep(0.15)  # put has written and released the writer lock, and is inside the slow `_changed`
    return t


def test_a_failed_patch_does_not_discard_the_workspace_another_put_just_made():
    store, rules = SlowChanged(":memory:"), Rules()
    store.bind_rules(rules)
    store.put("conversations", [{"id": "old", "currNode": "1"}])
    rules.discarded.clear()
    t = new_chat_in_the_gap(store)
    with pytest.raises(ExpectFailed):
        store.patch("conversations", ops("conversations", {"id": "old", "set": {"currNode": "2"}, "expect": {"currNode": "x"}}))
    t.join()
    assert rules.discarded == []


def test_a_conflicting_add_does_not_discard_the_workspace_another_put_just_made():
    store, rules = SlowChanged(":memory:"), Rules()
    store.bind_rules(rules)
    store.put("conversations", [{"id": "old"}])
    rules.discarded.clear()
    t = new_chat_in_the_gap(store)
    with pytest.raises(Conflict):
        store.add("conversations", [{"id": "old"}])
    t.join()
    assert rules.discarded == []


def test_a_refused_put_still_discards_what_prepare_made():
    class Refusing(Rules):
        def prepare(self, docs, stored):
            super().prepare(docs, stored)
            raise ValueError("no")

    store, rules = Store(":memory:"), Refusing()
    store.bind_rules(rules)
    with pytest.raises(ValueError):
        store.put("conversations", [{"id": "x"}])
    assert rules.discarded == ["W-x"]


def test_a_rolled_back_batch_sends_no_change_notification():
    store, rules = Store(":memory:"), Rules()
    store.bind_rules(rules)
    store.put("conversations", [{"id": "a", "currNode": "1"}, {"id": "b", "currNode": "1"}])
    rules.changed_calls.clear()
    with pytest.raises(ExpectFailed):
        store.patch("conversations", ops("conversations", {"id": "a", "set": {"currNode": "2"}}, {"id": "b", "expect": {"currNode": "x"}}))
    assert rules.changed_calls == []
    store.patch("conversations", ops("conversations", {"id": "a", "set": {"currNode": "2"}}))
    assert rules.changed_calls == [["a"]]


def _slow_merge(monkeypatch, pause: float = 0.3):
    """Holds the first patch between its SELECT and its UPDATE, so an unlocked second patch reads the same row."""
    real = db_module.merge
    first = threading.Event()
    inside = threading.Event()

    def merge(doc, op):
        if not first.is_set():
            first.set()
            inside.set()
            time.sleep(pause)
        return real(doc, op)

    monkeypatch.setattr(db_module, "merge", merge)
    return inside


def test_two_patches_on_one_row_never_read_the_same_version(monkeypatch):
    store = Store(":memory:")
    store.put("messages", [{"id": "p", "children": []}])
    inside = _slow_merge(monkeypatch)
    a = threading.Thread(target=store.patch, args=("messages", ops("messages", {"id": "p", "append": {"children": ["a"]}})))
    a.start()
    assert inside.wait(5)
    b = threading.Thread(target=store.patch, args=("messages", ops("messages", {"id": "p", "append": {"children": ["b"]}})))
    b.start()
    a.join(10)
    b.join(10)
    assert sorted(store.get_many("messages", ["p"])[0]["children"]) == ["a", "b"]


def test_a_delete_during_a_patch_leaves_the_row_gone(monkeypatch):
    store = Store(":memory:")
    store.put("messages", [{"id": "p", "children": []}])
    inside = _slow_merge(monkeypatch)
    a = threading.Thread(target=store.patch, args=("messages", ops("messages", {"id": "p", "append": {"children": ["a"]}})))
    a.start()
    assert inside.wait(5)
    store.delete("messages", ["p"])  # waits for the patch, then deletes
    a.join(10)
    assert store.get_many("messages", ["p"]) == [None]
    assert store.patch("messages", ops("messages", {"id": "p", "append": {"children": ["late"]}})) == [None]
    assert store.get_many("messages", ["p"]) == [None]


@pytest.mark.parametrize(("stored", "want"), [(1, True), (True, 1), (0, False), (False, 0), (0.0, False), (1, 1.0), (1.0, 1), ("1", 1), (None, 0), ([1], [True])])
def test_expect_is_an_exact_compare_with_json_types(stored, want):
    store = Store(":memory:")
    store.put("conversations", [{"id": "a", "n": stored}])
    with pytest.raises(ExpectFailed):
        store.patch("conversations", ops("conversations", {"id": "a", "set": {"n": "new"}, "expect": {"n": want}}))


def test_expect_of_the_same_value_and_type_passes_and_absent_equals_null():
    store = Store(":memory:")
    store.put("conversations", [{"id": "a", "n": 1, "flag": True, "tags": ["x"], "o": {"b": 1, "a": 2}}])
    done = store.patch("conversations", ops("conversations", {"id": "a", "set": {"z": 1}, "expect": {"n": 1, "flag": True, "tags": ["x"], "o": {"a": 2, "b": 1}, "missing": None}}))
    assert done[0]["z"] == 1


def test_remove_on_a_null_or_absent_field_leaves_it_alone():
    store = Store(":memory:")
    store.put("messages", [{"id": "a", "children": None}, {"id": "b"}])
    done = store.patch("messages", ops("messages", {"id": "a", "remove": {"children": ["x"]}}, {"id": "b", "remove": {"children": ["x"]}}))
    assert done == [{"id": "a", "children": None}, {"id": "b"}]


@pytest.mark.parametrize("bad", [float("nan"), float("inf"), -float("inf"), [float("nan")], {"k": float("inf")}])
def test_non_finite_numbers_are_refused(bad):
    for part in ({"set": {"x": bad}}, {"expect": {"x": bad}}):
        with pytest.raises(ValueError):
            validate("messages", {"patches": [{"id": "a", **part}]})
