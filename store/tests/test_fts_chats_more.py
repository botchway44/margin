"""More of the chat search (fts_chats.py): the page marker, the limits, the filters and the empty store."""

from __future__ import annotations

import json
import sqlite3
import threading
from pathlib import Path

import pytest

from chatstore import fts, fts_chats
from chatstore.db import Store
from chatstore.pager import BadCursor, encode_cursor


def msg(i: str, conv: str, role: str, text: str, ts: int = 1000, **extra: object) -> dict:
    return {"id": i, "convId": conv, "role": role, "content": text, "timestamp": ts, **extra}


def chat(i: str, name: str, last: int = 1, **extra: object) -> dict:
    return {"id": i, "name": name, "lastModified": last, **extra}


def search(store: Store, text: str, convs: list[str] | None = None, since: float | None = None, until: float | None = None,
           limit: object = None, cursor: str | None = None, marks: tuple[str, str] = fts.MARKS,
           messages_only: bool = False, scope: fts.Scope | None = None) -> dict:
    return store.search_chats(text, convs, since, until, limit, cursor, marks, messages_only, scope)


def test_a_page_marker_that_is_not_a_chat_key_is_refused(tmp_path: Path) -> None:
    store = Store(str(tmp_path / "s.db"))
    store.put("messages", [msg("m1", "c1", "user", "cedar")])
    for bad in [encode_cursor([1.0, 2]), encode_cursor([1.0, "c1", "best"]), "not a marker"]:
        with pytest.raises(BadCursor):
            search(store, "cedar", cursor=bad)


def test_a_page_marker_of_the_right_shape_walks_the_chats(tmp_path: Path) -> None:
    store = Store(str(tmp_path / "s.db"))
    store.put("messages", [msg(f"m{n}", f"c{n}", "user", "cedar") for n in range(4)])
    first = search(store, "cedar", limit=2)
    assert [r["convId"] for r in first["items"]] == ["c0", "c1"] and first["hasMore"] is True
    second = search(store, "cedar", limit=2, cursor=first["nextCursor"])
    assert [r["convId"] for r in second["items"]] == ["c2", "c3"] and second["hasMore"] is False


def test_the_page_size_is_clamped_and_a_bad_size_is_refused(tmp_path: Path) -> None:
    store = Store(str(tmp_path / "s.db"))
    store.put("messages", [msg(f"m{n}", f"c{n}", "user", "cedar") for n in range(250)])
    assert len(search(store, "cedar", limit=10_000)["items"]) == 200
    assert search(store, "cedar", limit="")["items"] == search(store, "cedar")["items"]
    for bad in [0, "many"]:
        with pytest.raises(ValueError):
            search(store, "cedar", limit=bad)


def test_more_than_five_hundred_chats_at_once_is_refused(tmp_path: Path) -> None:
    store = Store(str(tmp_path / "s.db"))
    store.put("messages", [msg(f"m{n}", f"c{n}", "user", "cedar") for n in range(501)])
    with pytest.raises(ValueError):
        search(store, "cedar", convs=[f"c{n}" for n in range(501)])


def test_the_time_window_keeps_messages_but_never_a_chat_name(tmp_path: Path) -> None:
    store = Store(str(tmp_path / "s.db"))
    store.put("conversations", [chat("c1", "cedar trip")])
    store.put("messages", [msg("m1", "c1", "user", "cedar", 100), msg("m2", "c1", "user", "cedar", 300)])
    assert [r["id"] for r in search(store, "cedar", since=200)["items"]] == ["m2"]
    assert [r["id"] for r in search(store, "cedar", until=200)["items"]] == ["m1"]
    assert [r["id"] for r in search(store, "cedar", since=200, until=200)["items"]] == ["c1"]


def test_a_scope_sees_only_the_chats_of_one_workspace(tmp_path: Path) -> None:
    store = Store(str(tmp_path / "s.db"))
    store.put("conversations", [chat("c1", "cedar one", 1, workspaceId="w1"), chat("c2", "cedar two", 1, workspaceId="w2")])
    store.put("messages", [msg("m1", "c1", "user", "cedar"), msg("m2", "c2", "user", "cedar")])
    assert [r["convId"] for r in search(store, "cedar", scope=fts_chats.Scope("w1"))["items"]] == ["c1"]
    assert [r["convId"] for r in search(store, "cedar", scope=fts_chats.Scope(None))["items"]] == []


def test_an_empty_store_finds_nothing_and_says_so(tmp_path: Path) -> None:
    store = Store(str(tmp_path / "s.db"))
    assert search(store, "cedar") == {"items": [], "nextCursor": None, "hasMore": False}


def test_a_wordless_query_finds_nothing_even_with_a_page_marker(tmp_path: Path) -> None:
    store = Store(str(tmp_path / "s.db"))
    store.put("messages", [msg("m1", "c1", "user", "cedar")])
    assert search(store, "   ")["items"] == []
    assert search(store, "   ", cursor=encode_cursor([1.0, "c1", "all"]))["items"] == []


def test_a_page_marker_past_the_last_chat_returns_an_empty_page(tmp_path: Path) -> None:
    store = Store(str(tmp_path / "s.db"))
    store.put("messages", [msg("m1", "c1", "user", "cedar")])
    assert search(store, "cedar", cursor=encode_cursor([99.0, "c9", "all"])) == {"items": [], "nextCursor": None, "hasMore": False}


def test_the_search_runs_on_the_connection_it_is_given(tmp_path: Path) -> None:
    db = sqlite3.connect(str(tmp_path / "s.db"))
    db.executescript("CREATE TABLE docs (tbl TEXT NOT NULL, id TEXT NOT NULL, data TEXT NOT NULL, PRIMARY KEY (tbl, id)) WITHOUT ROWID;")
    fts.ensure(db)
    db.execute("INSERT INTO docs VALUES ('messages', 'm1', ?)", (json.dumps(msg("m1", "c1", "user", "cedar")),))
    found = fts_chats.search_chats(db, threading.Lock(), "cedar")
    assert [(r["id"], r["convId"]) for r in found["items"]] == [("m1", "c1")] and found["hasMore"] is False
    db.close()