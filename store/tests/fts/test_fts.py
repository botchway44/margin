"""Search without the big model: SQLite FTS5 over messages, notebook pages and episode transcripts (C-113 PR 6)."""

import json
import sqlite3
import threading
import time
import urllib.error
import urllib.parse
import urllib.request
from pathlib import Path

import pytest

from chatstore.chatdirs import ChatDirs
from chatstore.db import Store
from chatstore.episodes import save_episode, search_episodes
from chatstore.fts import match_query
from chatstore.notebook import PRIVATE_PREF, Notebook
from chatstore.pager import BadCursor
from chatstore.prefs import Prefs
from chatstore.privacy import PRIVATE_MARK
from chatstore.server import make_server


def msg(i: str, conv: str, role: str, text: str, ts: int = 1000, **extra: object) -> dict:
    return {"id": i, "convId": conv, "role": role, "content": text, "timestamp": ts, **extra}


def chat(i: str, name: str, **extra: object) -> dict:
    return {"id": i, "name": name, "lastModified": 1, **extra}


def hits(store: Store, q: str, **kw: object) -> list[str]:
    """Every hit, by following the cursor (a page is at most 200)."""
    found, cursor = [], None
    while True:
        page = store.search_messages(q, cursor=cursor, **kw)
        found += [h["id"] for h in page["items"]]
        cursor = page["nextCursor"]
        if not page["hasMore"]:
            return found


# ---- the query is user text: it must never reach FTS5 as syntax --------------------------------

@pytest.mark.parametrize("text", ['"', 'a AND', 'OR b', 'x*', 'title:foo', '(', ')', 'NEAR(a b)', "it's", '-x', '^y', 'a "b', '***', ':', '\\', 'NOT', '{}[]'])
def test_user_text_never_raises_a_syntax_error(tmp_path: Path, text: str) -> None:
    store = Store(str(tmp_path / "s.db"))
    store.put("messages", [msg("m1", "c1", "user", "we chose the title foo and a b x y")])
    store.search_messages(text)  # must not raise


def test_match_query_quotes_every_word_and_drops_filler() -> None:
    assert match_query("") is None and match_query("***") is None
    assert match_query('what did we decide about "Paris"?') == '"decide" "Paris"'
    assert match_query("and or") == '"and" "or"'  # only filler would leave nothing, so keep it as plain words
    assert match_query("alpha zebra", any_word=True) == '"alpha" OR "zebra"'
    assert match_query("tam", prefix_last=True) == '"tam"*'


# ---- the index follows the documents (triggers) ------------------------------------------------

def test_insert_replace_delete_keep_the_index_in_step(tmp_path: Path) -> None:
    store = Store(str(tmp_path / "s.db"))
    store.put("messages", [msg("m1", "c1", "user", "the budget is forty thousand cedis")])
    assert hits(store, "budget") == ["m1"]
    store.put("messages", [msg("m1", "c1", "user", "the plan is a garden")])  # same id, new text
    assert hits(store, "budget") == [] and hits(store, "garden") == ["m1"]
    store.add("messages", [msg("m2", "c1", "assistant", "garden gnomes are cheap")])
    assert sorted(hits(store, "garden")) == ["m1", "m2"]
    store.delete("messages", ["m1"])
    assert hits(store, "garden") == ["m2"]
    store.delete_where("messages", "convId", "eq", "c1")
    assert hits(store, "garden") == []


def test_only_what_the_person_could_read_is_indexed(tmp_path: Path) -> None:
    store = Store(str(tmp_path / "s.db"))
    store.put("messages", [
        msg("t", "c1", "tool", "SECRET-TOOL-OUTPUT from a connected account"),
        msg("a", "c1", "assistant", "", toolCalls=json.dumps([{"function": {"name": "x", "arguments": "SECRET-ARGS"}}])),
        msg("s", "c1", "user", "SECRET-SYNTHETIC", isSynthetic=True),
        msg("l", "c1", "user", [{"type": "text", "text": "list shaped"}]),  # not plain text: skipped, not an error
        msg("ok", "c1", "user", "visible words"),
    ])
    assert hits(store, "SECRET") == [] and hits(store, "TOOL") == [] and hits(store, "synthetic") == []
    assert hits(store, "visible") == ["ok"]


def test_chat_names_are_searched_too_and_marked_as_names(tmp_path: Path) -> None:
    store = Store(str(tmp_path / "s.db"))
    store.put("conversations", [chat("c1", "Trip to Kumasi")])
    items = store.search_messages("kumasi")["items"]
    assert [(i["kind"], i["convId"]) for i in items] == [("chat", "c1")]


# ---- ranking, snippets, filters, paging ---------------------------------------------------------

def test_best_match_first_with_a_marked_snippet(tmp_path: Path) -> None:
    store = Store(str(tmp_path / "s.db"))
    store.put("messages", [
        msg("m1", "c1", "user", "we mentioned the kitchen once in passing " + "filler " * 40),
        msg("m2", "c2", "user", "kitchen kitchen kitchen renovation budget"),
        msg("m3", "c3", "user", "nothing about that"), msg("m4", "c3", "user", "weather today"), msg("m5", "c3", "user", "more words here"),
    ])
    items = store.search_messages("kitchen")["items"]
    assert items[0]["id"] == "m2" and items[0]["score"] > items[1]["score"] and "[kitchen]" in items[0]["snippet"].lower()


def test_plurals_and_endings_match_and_a_loose_question_still_finds_the_decision(tmp_path: Path) -> None:
    store = Store(str(tmp_path / "s.db"))
    store.put("messages", [msg("m1", "c1", "assistant", "We decided to use Postgres databases for billing.")])
    assert hits(store, "database") == ["m1"]
    assert hits(store, "what did we decide about the billing database") == ["m1"]  # filler dropped, porter stems decide/decided


def test_one_unmatched_word_falls_back_to_any_word(tmp_path: Path) -> None:
    store = Store(str(tmp_path / "s.db"))
    store.put("messages", [msg("m1", "c1", "user", "alpha beta")])
    assert hits(store, "alpha zebra") == ["m1"]


def test_filters_by_chat_and_by_time(tmp_path: Path) -> None:
    store = Store(str(tmp_path / "s.db"))
    store.put("messages", [msg("m1", "c1", "user", "rent", 100), msg("m2", "c2", "user", "rent", 200), msg("m3", "c2", "user", "rent", 300)])
    assert sorted(hits(store, "rent", convs=["c2"])) == ["m2", "m3"]
    assert hits(store, "rent", since=250) == ["m3"]
    assert hits(store, "rent", until=150) == ["m1"]
    assert sorted(hits(store, "rent", convs=[])) == ["m1", "m2", "m3"]  # no list means every chat


def test_pages_walk_every_hit_once_with_a_cursor(tmp_path: Path) -> None:
    store = Store(str(tmp_path / "s.db"))
    store.put("messages", [msg(f"m{n:03d}", "c1", "user", "rent " + "x " * (n % 7), n) for n in range(25)])
    seen, cursor = [], None
    while True:
        page = store.search_messages("rent", limit=4, cursor=cursor)
        seen += [i["id"] for i in page["items"]]
        assert len(page["items"]) <= 4
        cursor = page["nextCursor"]
        if not page["hasMore"]:
            break
    assert sorted(seen) == [f"m{n:03d}" for n in range(25)]
    with pytest.raises(BadCursor):
        store.search_messages("rent", cursor="not-a-cursor")


def test_empty_or_wordless_query_finds_nothing(tmp_path: Path) -> None:
    store = Store(str(tmp_path / "s.db"))
    assert store.search_messages("")["items"] == [] and store.search_messages("***")["hasMore"] is False


# ---- the list search on the chat name now also finds words inside a chat ------------------------

def test_the_list_search_matches_message_words_not_only_the_name(tmp_path: Path) -> None:
    store = Store(str(tmp_path / "s.db"))
    store.put("conversations", [chat("c1", "Untitled"), chat("c2", "Cooking"), chat("c3", "Other")])
    store.put("messages", [msg("m1", "c1", "user", "my cousin Abena lives in Tamale")])
    got = lambda q: [c["id"] for c in store.page("conversations", "lastModified", name_contains=q)["items"]]
    assert got("tamale") == ["c1"] and got("cook") == ["c2"] and got("nothing here") == []
    assert got("tam") == ["c1"]  # typing in progress: the last word is a prefix
    assert got('100%') == [] and got('"') == []  # wildcards and quotes are text


# ---- an existing database gets the index on open, safely, any number of times --------------------

def old_database(path: Path, n: int) -> None:
    db = sqlite3.connect(path)
    db.executescript("CREATE TABLE docs (tbl TEXT NOT NULL, id TEXT NOT NULL, data TEXT NOT NULL, PRIMARY KEY (tbl, id)) WITHOUT ROWID;")
    db.executemany("INSERT INTO docs VALUES ('messages', ?, ?)", [(f"m{i}", json.dumps(msg(f"m{i}", "c1", "user", f"old message number {i} about cedar"))) for i in range(n)])
    db.execute("INSERT INTO docs VALUES ('conversations', 'c1', ?)", (json.dumps(chat("c1", "Old chat")),))
    db.commit()
    db.close()


def test_an_old_database_is_backfilled_once_and_reopening_changes_nothing(tmp_path: Path) -> None:
    path = tmp_path / "old.db"
    old_database(path, 300)
    store = Store(str(path))
    assert len(hits(store, "cedar")) == 300
    store.close()
    again = Store(str(path))  # the migration runs again: nothing doubles
    assert len(hits(again, "cedar")) == 300
    again.put("messages", [msg("m7", "c1", "user", "now about maple")])
    again.close()
    third = Store(str(path))
    assert hits(third, "maple") == ["m7"] and len(hits(third, "cedar")) == 299
    rows = sqlite3.connect(path).execute("SELECT COUNT(*) FROM docs").fetchone()[0]
    assert rows == 301  # the documents themselves were never touched


def test_an_unfinished_backfill_is_finished_on_the_next_open(tmp_path: Path) -> None:
    path = tmp_path / "half.db"
    old_database(path, 50)
    store = Store(str(path))
    store.close()
    db = sqlite3.connect(path)
    db.execute("DELETE FROM fts_meta")  # as if the marker was never written
    db.commit()
    db.close()
    assert len(hits(Store(str(path)), "cedar")) == 50


# ---- large database: a search must stay fast ----------------------------------------------------

def test_twenty_thousand_messages_search_in_milliseconds(tmp_path: Path) -> None:
    path = tmp_path / "big.db"
    old_database(path, 0)
    db = sqlite3.connect(path)
    words = "alpha beta gamma delta epsilon zeta eta theta iota kappa lambda mu".split()
    db.executemany("INSERT INTO docs VALUES ('messages', ?, ?)", [(f"m{i}", json.dumps(msg(f"m{i}", f"c{i % 200}", "user", f"{words[i % 12]} {words[(i * 7) % 12]} filler text number {i}" + (" needle" if i == 12345 else "")))) for i in range(20_000)])
    db.commit()
    db.close()
    store = Store(str(path))
    started = time.perf_counter()
    assert hits(store, "needle") == ["m12345"]
    assert time.perf_counter() - started < 0.5


# ---- notebook pages ------------------------------------------------------------------------------

def nb_messages() -> list[dict]:
    return [
        {"id": "m1", "role": "user", "content": "Which supplier gives the best price for cedar planks?", "timestamp": 1_700_000_000_000},
        {"id": "m2", "role": "assistant", "content": "Kofi Timber quotes 40 cedis per plank.", "timestamp": 1_700_000_001_000},
        {"id": "m3", "role": "user", "content": "And for the roofing sheets?", "timestamp": 1_700_000_002_000},
        {"id": "m4", "role": "assistant", "content": "Sheets cost 90 cedis at Accra Metals.", "timestamp": 1_700_000_003_000},
    ]


def test_notebook_search_uses_the_index_and_follows_new_pages(tmp_path: Path) -> None:
    nb = Notebook(ChatDirs.at(tmp_path))
    nb.sync("c-1", nb_messages()[:2])
    assert [f["page"] for f in nb.search("c-1", "supplier cedar")] == [1]
    nb.sync("c-1", nb_messages())
    found = nb.search("c-1", "roofing sheets")
    assert [f["page"] for f in found] == [2] and "roofing" in found[0]["snippet"]
    assert (tmp_path / "index" / "notebook.sqlite").exists()


def test_notebook_pages_written_before_the_index_existed_are_found(tmp_path: Path) -> None:
    nb = Notebook(ChatDirs.at(tmp_path))
    nb.sync("c-1", nb_messages())
    (tmp_path / "index" / "notebook.sqlite").unlink()
    for extra in (tmp_path / "index").glob("notebook.sqlite-*"):
        extra.unlink()
    fresh = Notebook(ChatDirs.at(tmp_path))  # an old install: pages on disk, no index
    assert [f["page"] for f in fresh.search("c-1", "roofing")] == [2]
    assert [f["page"] for f in fresh.search("c-1", "roofing")] == [2]  # and again: no duplicates


def test_notebook_the_persons_words_count_more_than_tool_output(tmp_path: Path) -> None:
    nb = Notebook(ChatDirs.at(tmp_path), keep_private=lambda: False)
    calls = json.dumps([{"function": {"name": "sandbox_run", "arguments": "{}"}}])
    nb.sync("c-1", [
        {"id": "a", "role": "user", "content": "start", "timestamp": 1},
        {"id": "b", "role": "assistant", "content": "", "toolCalls": calls, "timestamp": 2},
        {"id": "c", "role": "tool", "content": "pelican pelican", "toolCallId": "c1", "timestamp": 3},
        {"id": "d", "role": "user", "content": "pelican", "timestamp": 4},
        {"id": "e", "role": "assistant", "content": "ok", "timestamp": 5},
    ])
    assert [f["page"] for f in nb.search("c-1", "pelican")][0] == 2


def test_notebook_private_chats_and_private_tool_output_are_not_searchable(tmp_path: Path) -> None:
    prefs = Prefs(tmp_path / "prefs.json")
    prefs.set(PRIVATE_PREF, json.dumps(["c-secret"]))
    nb = Notebook(ChatDirs.at(tmp_path / "nb"), prefs=prefs, private_tool=lambda name: name == "mail_read")
    nb.sync("c-secret", [{"id": "m1", "role": "user", "content": "my passport is X123", "timestamp": 1}, {"id": "m2", "role": "assistant", "content": "noted passport", "timestamp": 2}])
    assert nb.search("c-secret", "passport") == []
    calls = json.dumps([{"id": "k1", "type": "function", "function": {"name": "mail_read", "arguments": "{\"q\": \"LEAK-ARG\"}"}}])
    nb.sync("c-open", [
        {"id": "a", "role": "user", "content": "check my mail", "timestamp": 1},
        {"id": "b", "role": "assistant", "content": "", "toolCalls": calls, "timestamp": 2},
        {"id": "c", "role": "tool", "content": "LEAK-BODY the account balance", "toolCallId": "k1", "timestamp": 3},
    ])
    assert nb.search("c-open", "LEAK") == [] and nb.search("c-open", "balance") == []
    assert [f["page"] for f in nb.search("c-open", "mail")] == [1]


def test_notebook_search_input_is_text_not_syntax(tmp_path: Path) -> None:
    nb = Notebook(ChatDirs.at(tmp_path))
    nb.sync("c-1", nb_messages())
    for text in ['"', "a AND", "x*", "title:foo", "(", "NEAR(a b)"]:
        nb.search("c-1", text)


# ---- episodes ------------------------------------------------------------------------------------

def test_episodes_are_searched_across_a_chat_with_a_snippet(tmp_path: Path) -> None:
    save_episode(ChatDirs.at(tmp_path), "c-1", 1, [{"role": "user", "content": "The wifi password is BANANA-7731 for the guests."}], "guest wifi")
    save_episode(ChatDirs.at(tmp_path), "c-1", 2, [{"role": "user", "content": "We booked the venue in Takoradi."}], "venue")
    save_episode(ChatDirs.at(tmp_path), "c-2", 1, [{"role": "user", "content": "venue elsewhere"}], "other chat")
    found = search_episodes(ChatDirs.at(tmp_path), "c-1", "venue", known=lambda _conv: True)
    assert [f["episode"] for f in found] == [2] and "Takoradi" in found[0]["snippet"]
    assert [f["episode"] for f in search_episodes(ChatDirs.at(tmp_path), "c-1", "wifi guests", known=lambda _conv: True)] == [1]
    assert sorted((f["conv"], f["episode"]) for f in search_episodes(ChatDirs.at(tmp_path), None, "venue", known=lambda _conv: True)) == [("c-1", 2), ("c-2", 1)]


def test_episodes_saved_again_replace_their_index_row(tmp_path: Path) -> None:
    save_episode(ChatDirs.at(tmp_path), "c-1", 1, [{"role": "user", "content": "first draft mango"}], "s")
    save_episode(ChatDirs.at(tmp_path), "c-1", 1, [{"role": "user", "content": "second draft papaya"}], "s")
    assert search_episodes(ChatDirs.at(tmp_path), "c-1", "mango", known=lambda _conv: True) == [] and len(search_episodes(ChatDirs.at(tmp_path), "c-1", "papaya", known=lambda _conv: True)) == 1


def test_episodes_written_before_the_index_existed_are_found(tmp_path: Path) -> None:
    save_episode(ChatDirs.at(tmp_path), "c-1", 1, [{"role": "user", "content": "lychee orchard"}], "s")
    (tmp_path / "index" / "episodes.sqlite").unlink()
    assert [f["episode"] for f in search_episodes(ChatDirs.at(tmp_path), "c-1", "lychee", known=lambda _conv: True)] == [1]


def test_private_tool_output_never_enters_the_episode_index(tmp_path: Path) -> None:
    calls = json.dumps([{"id": "k1", "type": "function", "function": {"name": "mail_read", "arguments": "{}"}}])
    messages = [{"role": "assistant", "content": "", "toolCalls": calls}, {"role": "tool", "content": "LEAK-BODY secret", "toolCallId": "k1"}, {"role": "user", "content": "thanks"}]
    save_episode(ChatDirs.at(tmp_path), "c-1", 1, messages, "s", private_tool=lambda n: n == "mail_read")
    assert search_episodes(ChatDirs.at(tmp_path), "c-1", "LEAK", known=lambda _conv: True) == [] and search_episodes(ChatDirs.at(tmp_path), "c-1", "secret", known=lambda _conv: True) == []
    assert PRIVATE_MARK  # the transcript carries the mark instead (tests/memory/test_episodes.py)


def test_episode_search_input_is_text_not_syntax(tmp_path: Path) -> None:
    save_episode(ChatDirs.at(tmp_path), "c-1", 1, [{"role": "user", "content": "hello"}], "s")
    for text in ['"', "a AND", "x*", "title:foo", "(", ""]:
        search_episodes(ChatDirs.at(tmp_path), "c-1", text, known=lambda _conv: True)


# ---- over HTTP -----------------------------------------------------------------------------------

def serve(store: Store, **kw: object):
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


def test_http_search_route_pages_filters_and_refuses_bad_input(tmp_path: Path) -> None:
    store = Store(str(tmp_path / "s.db"))
    store.put("messages", [msg(f"m{n}", "c1" if n % 2 else "c2", "user", f"rent {n}", n) for n in range(10)])
    get, server = serve(store)
    try:
        status, body = get("/api/search/messages?q=rent&limit=3")
        assert status == 200 and len(body["items"]) == 3 and body["hasMore"] and body["nextCursor"]
        status, more = get("/api/search/messages?q=rent&limit=3&cursor=" + urllib.parse.quote(body["nextCursor"]))
        assert status == 200 and not set(i["id"] for i in body["items"]) & set(i["id"] for i in more["items"])
        status, only = get("/api/search/messages?q=rent&conv=c1&limit=50")
        assert status == 200 and {i["convId"] for i in only["items"]} == {"c1"}
        assert get("/api/search/messages?q=rent&cursor=zzz")[0] == 400
        assert get("/api/search/messages?q=rent&limit=0")[0] == 400
        assert get("/api/search/messages?q=%22")[0] == 200
        assert get("/api/search/messages?q=rent&from=abc")[0] == 400
    finally:
        server.shutdown()


def test_http_notebook_search_also_returns_episode_hits(tmp_path: Path) -> None:
    store = Store(str(tmp_path / "s.db"))
    store.put("conversations", [{"id": "c-1", "name": "a chat", "lastModified": 1}])  # a chat without a conversation row counts as deleted (C-445 D1): its episodes are not indexed again
    dirs = ChatDirs.at(tmp_path)
    nb = Notebook(dirs)
    nb.sync("c-1", nb_messages())
    save_episode(dirs, "c-1", 1, [{"role": "user", "content": "the secret word is BANANA-7731"}], "s")
    get, server = serve(store, notebook=nb, chat_dirs=dirs)
    try:
        status, body = get("/api/notebook?conv=c-1&what=search&q=banana")
        assert status == 200 and body["found"] == [] and [e["episode"] for e in body["episodes"]] == [1]
        status, body = get("/api/notebook?conv=c-1&what=search&q=roofing")
        assert status == 200 and [f["page"] for f in body["found"]] == [2]
    finally:
        server.shutdown()


def test_output_read_results_are_not_searchable_with_the_real_privacy_rules(tmp_path: Path) -> None:
    """output_read can hand back the whole text of a private tool's output: with privacy.py's own default (not a test stub) it must not be indexed."""
    calls = json.dumps([{"id": "k1", "type": "function", "function": {"name": "output_read", "arguments": "{\"id\": \"abc\"}"}}])
    messages = [{"id": "a", "role": "user", "content": "read the rest", "timestamp": 1}, {"id": "b", "role": "assistant", "content": "", "toolCalls": calls, "timestamp": 2},
                {"id": "c", "role": "tool", "content": "LEAKWORD from the saved output", "toolCallId": "k1", "timestamp": 3}]
    nb = Notebook(ChatDirs.at(tmp_path / "nb"))
    nb.sync("c-1", messages)
    assert nb.search("c-1", "LEAKWORD") == []
    save_episode(ChatDirs.at(tmp_path / "ep"), "c-1", 1, [{"role": m["role"], "content": m["content"], **({"toolCalls": m["toolCalls"]} if "toolCalls" in m else {}), **({"toolCallId": m["toolCallId"]} if "toolCallId" in m else {})} for m in messages], "s")
    assert search_episodes(ChatDirs.at(tmp_path / "ep"), "c-1", "LEAKWORD", known=lambda _conv: True) == []
    store = Store(str(tmp_path / "s.db"))
    store.put("messages", [{**m, "convId": "c-1"} for m in messages])
    assert hits(store, "LEAKWORD") == []
