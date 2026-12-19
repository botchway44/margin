"""The search dialog's search: one row per chat, best message first, the person's words counting more (fts_chats.py)."""

from __future__ import annotations

import json
import threading
import time
import urllib.error
import urllib.parse
import urllib.request
from pathlib import Path

from chatstore.db import Store
from chatstore.server import make_server


def msg(i: str, conv: str, role: str, text: str, ts: int = 1000, **extra: object) -> dict:
    return {"id": i, "convId": conv, "role": role, "content": text, "timestamp": ts, **extra}


def chat(i: str, name: str, last: int = 1, **extra: object) -> dict:
    return {"id": i, "name": name, "lastModified": last, **extra}


def every_chat(store: Store, q: str, **kw: object) -> list[dict]:
    found, cursor = [], None
    while True:
        page = store.search_chats(q, cursor=cursor, **kw)
        found += page["items"]
        cursor = page["nextCursor"]
        if not page["hasMore"]:
            return found


def test_one_row_per_chat_with_its_best_message(tmp_path: Path) -> None:
    store = Store(str(tmp_path / "s.db"))
    store.put("messages", [
        msg("m1", "c1", "assistant", "kitchen " + "filler " * 40),
        msg("m2", "c1", "assistant", "kitchen kitchen kitchen renovation"),
        msg("m3", "c2", "assistant", "the kitchen once"),
    ])
    rows = every_chat(store, "kitchen")
    assert [r["convId"] for r in rows].count("c1") == 1 and {r["convId"] for r in rows} == {"c1", "c2"}
    assert next(r for r in rows if r["convId"] == "c1")["id"] == "m2"


def test_the_persons_words_count_more_than_the_models(tmp_path: Path) -> None:
    store = Store(str(tmp_path / "s.db"))
    store.put("messages", [
        msg("a", "answer", "assistant", "mango salsa recipe"),
        msg("u", "asked", "user", "mango salsa recipe"),
    ])
    assert [r["convId"] for r in every_chat(store, "mango")] == ["asked", "answer"]
    assert hits_in_order(store) == ["u", "a"]  # the plain message search ranks the same way


def hits_in_order(store: Store) -> list[str]:
    return [h["id"] for h in store.search_messages("mango")["items"]]


def test_snippet_marks_are_the_callers_own_so_text_with_brackets_is_not_confused(tmp_path: Path) -> None:
    store = Store(str(tmp_path / "s.db"))
    store.put("messages", [msg("m1", "c1", "user", "see [1] for the cedar table")])
    plain = store.search_chats("cedar")["items"][0]["snippet"]
    marked = store.search_chats("cedar", marks=("\x02", "\x03"))["items"][0]["snippet"]
    assert "[cedar]" in plain and "\x02cedar\x03" in marked and "[1]" in marked


def test_pages_walk_every_chat_once(tmp_path: Path) -> None:
    store = Store(str(tmp_path / "s.db"))
    store.put("messages", [msg(f"m{n}", f"c{n % 25}", "user", f"rent {n} " + "x " * (n % 7)) for n in range(100)])
    seen, cursor = [], None
    while True:
        page = store.search_chats("rent", limit=10, cursor=cursor)
        assert len(page["items"]) <= 10
        seen += [r["convId"] for r in page["items"]]
        cursor = page["nextCursor"]
        if not page["hasMore"]:
            break
    assert len(seen) == 25 and len(set(seen)) == 25


def test_chat_names_match_and_a_wordless_query_finds_nothing(tmp_path: Path) -> None:
    store = Store(str(tmp_path / "s.db"))
    store.put("conversations", [chat("c1", "Lisbon trip plan")])
    rows = every_chat(store, "lisbon")
    assert [(r["convId"], r["kind"]) for r in rows] == [("c1", "chat")]
    assert store.search_chats("   ")["items"] == [] and store.search_chats('"')["items"] == []


def test_private_tool_output_and_tool_arguments_are_never_found(tmp_path: Path) -> None:
    store = Store(str(tmp_path / "s.db"))
    calls = json.dumps([{"id": "k1", "type": "function", "function": {"name": "mail_read", "arguments": '{"q":"LEAKARG"}'}}])
    store.put("messages", [
        msg("m1", "c1", "assistant", "", toolCalls=calls),
        msg("m2", "c1", "tool", "LEAKBODY private mail text", toolCallId="k1"),
        msg("m3", "c1", "user", "thanks"),
    ])
    assert every_chat(store, "LEAKBODY") == [] and every_chat(store, "LEAKARG") == []


def test_messages_only_keeps_a_chat_name_from_hiding_what_was_said(tmp_path: Path) -> None:
    store = Store(str(tmp_path / "s.db"))
    store.put("conversations", [chat("c1", "Lisbon")])
    store.put("messages", [msg("m1", "c1", "assistant", "we flew to lisbon in spring " + "filler " * 30)])
    assert store.search_chats("lisbon")["items"][0]["kind"] == "chat"  # the short name ranks first
    only = store.search_chats("lisbon", messages_only=True)["items"]
    assert [(r["id"], r["kind"]) for r in only] == [("m1", "message")]


def test_filters_by_chat_and_time(tmp_path: Path) -> None:
    store = Store(str(tmp_path / "s.db"))
    store.put("messages", [msg("m1", "c1", "user", "rent", 100), msg("m2", "c2", "user", "rent", 200)])
    assert [r["convId"] for r in every_chat(store, "rent", convs=["c2"])] == ["c2"]
    assert [r["convId"] for r in every_chat(store, "rent", since=150)] == ["c2"]


def test_the_name_scope_leaves_chats_found_only_by_their_messages_out(tmp_path: Path) -> None:
    store = Store(str(tmp_path / "s.db"))
    store.put("conversations", [chat("c1", "Budget 2027", 2), chat("c2", "Holiday", 1)])
    store.put("messages", [msg("m1", "c2", "user", "the budget is tight")])
    both = store.page("conversations", "lastModified", True, None, None, None, None, None, "budget")
    named = store.page("conversations", "lastModified", True, None, None, None, None, None, "budget", True)
    assert [c["id"] for c in both["items"]] == ["c1", "c2"] and [c["id"] for c in named["items"]] == ["c1"]


def serve(store: Store):
    server = make_server(store, 0, {"http://127.0.0.1:8123"})
    threading.Thread(target=server.serve_forever, daemon=True).start()
    base = f"http://127.0.0.1:{server.server_port}"

    def get(path: str):
        try:
            with urllib.request.urlopen(base + path) as r:
                return r.status, json.load(r)
        except urllib.error.HTTPError as e:
            return e.code, json.load(e)

    return get, server


def test_http_group_and_scope_options(tmp_path: Path) -> None:
    store = Store(str(tmp_path / "s.db"))
    store.put("conversations", [chat("c1", "Budget 2027", 2), chat("c2", "Holiday", 1)])
    store.put("messages", [msg(f"m{n}", f"c{n % 2 + 1}", "user", f"budget talk {n}", n) for n in range(6)])
    get, server = serve(store)
    try:
        assert get("/api/search/messages?q=budget&group=chat&kind=nope")[0] == 400
        status, body = get("/api/search/messages?q=budget&group=chat&kind=message&hl=1&limit=1")
        assert status == 200 and len(body["items"]) == 1 and body["hasMore"] and "\x02" in body["items"][0]["snippet"]
        status, more = get("/api/search/messages?q=budget&group=chat&hl=1&limit=1&cursor=" + urllib.parse.quote(body["nextCursor"]))
        assert status == 200 and more["items"][0]["convId"] != body["items"][0]["convId"]
        assert get("/api/search/messages?q=budget&group=chat&cursor=zzz")[0] == 400
        assert get("/api/search/messages?q=budget&group=nope")[0] == 400
        status, named = get("/api/conversations?limit=10&q=holiday&scope=name")
        assert status == 200 and [c["id"] for c in named["items"]] == ["c2"]
        assert get("/api/conversations?limit=10&q=x&scope=nope")[0] == 400
    finally:
        server.shutdown()


def test_five_thousand_chats_a_common_word_answers_in_milliseconds(tmp_path: Path) -> None:
    store = Store(str(tmp_path / "big.db"))
    words = "alpha beta gamma delta epsilon zeta eta theta iota kappa".split()
    store.put("messages", [msg(f"m{i}", f"c{i % 5000}", "user" if i % 2 else "assistant", f"{words[i % 10]} {words[(i * 3) % 10]} filler text {i}", i) for i in range(50_000)])
    started = time.perf_counter()
    page = store.search_chats("alpha")
    assert len(page["items"]) == 20 and page["hasMore"]
    assert time.perf_counter() - started < 1.0
