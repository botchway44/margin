"""Slice S4: both search routes fuse the word list and the meaning list (C-445 plan section 3). Real HTTP routes, a topic embedder, no model."""

from __future__ import annotations

import json
from pathlib import Path
from urllib.parse import unquote, urlencode

import pytest
from hybrid_fakes import FakeClock
from wire_fakes import TopicEmbedder, rig, topic_vector

from chatstore import hybrid_routes
from chatstore.hybrid_embedder import LlamaEmbedder
from chatstore.hybrid_server import FixedServer

CAR_CHAT = [("user", "my car needs new tires"), ("assistant", "ok, I will book it"), ("user", "the automobile was serviced yesterday"), ("assistant", "it runs well now"), ("user", "tell me about lodging"), ("assistant", "the hotel is near the station")]
RRF_K = 60  # the benchmark's constants, written out here on purpose: importing the store's would make a changed constant pass its own test
FUSE_DEPTH = 50
ITEM_KEYS = ["id", "convId", "kind", "role", "timestamp", "snippet", "score"]


def messages(rig_, **query: str) -> dict:
    return rig_.json("/api/search/messages?" + urlencode(query))


def test_the_message_route_fuses_and_a_hit_found_by_meaning_alone_has_the_normal_shape(tmp_path: Path) -> None:
    with rig(tmp_path) as r:
        r.put_chat("c1", CAR_CHAT)
        r.settle()
        got = messages(r, q="car")
        words_only = r.store.search_messages("car")
    assert [i["id"] for i in words_only["items"]] == ["c1-0"]
    ids = [i["id"] for i in got["items"]]
    assert ids[:2] == ["c1-0", "c1-2"]  # c1-2 says "automobile": the words never reach it; the other four chats' messages follow, cosine 0 (the meaning list holds every embedded message of the scope)
    assert len(ids) == 6 and [i["score"] for i in got["items"][2:]] == [round(1 / (RRF_K + r), 6) for r in range(3, 7)]
    first, second = got["items"][:2]
    assert first["score"] == round(2 / (RRF_K + 1), 6) and second["score"] == round(1 / (RRF_K + 2), 6)
    assert list(first) == ITEM_KEYS and list(second) == ITEM_KEYS
    assert first["snippet"] == words_only["items"][0]["snippet"]  # the word hit keeps its marked snippet
    assert second == {"id": "c1-2", "convId": "c1", "kind": "message", "role": "user", "timestamp": 1002, "snippet": "the automobile was serviced yesterday", "score": round(1 / (RRF_K + 2), 6)}
    assert got["nextCursor"] is None and got["hasMore"] is False and set(got) == {"items", "nextCursor", "hasMore"}


def test_a_dense_only_snippet_is_cut_at_160_characters_on_one_line(tmp_path: Path) -> None:
    long = "the automobile " + "and so on " * 40
    with rig(tmp_path) as r:
        r.put_chat("c1", [("user", long.replace(" and", "\n and"))])
        r.settle()
        item = messages(r, q="car")["items"][0]
    assert len(item["snippet"]) == 160 and item["snippet"].endswith("…") and "\n" not in item["snippet"]


def test_limit_cuts_the_fused_list(tmp_path: Path) -> None:
    with rig(tmp_path) as r:
        r.put_chat("c1", CAR_CHAT)
        r.settle()
        assert [i["id"] for i in messages(r, q="car", limit="1")["items"]] == ["c1-0"]
        assert len(messages(r, q="car", limit="2")["items"]) == 2


def test_from_and_to_apply_to_message_vectors(tmp_path: Path) -> None:
    with rig(tmp_path) as r:
        r.put_chat("c1", CAR_CHAT)
        r.settle()
        late = [i["id"] for i in messages(r, q="car", **{"from": "1001"})["items"]]
        assert late[0] == "c1-2" and "c1-0" not in late  # c1-0 is older than from: neither list holds it
        assert [i["id"] for i in messages(r, q="car", to="1002")["items"]] == ["c1-0", "c1-1"]  # to is exclusive: c1-2 is out of both lists


def test_conv_and_workspace_scope_bound_the_meaning_list(tmp_path: Path) -> None:
    with rig(tmp_path) as r:
        r.put_chat("c1", [("user", "the automobile was serviced")], workspace="w1")
        r.put_chat("c2", [("user", "a vehicle for sale")], workspace="w2")
        r.put_chat("c3", [("user", "my car is red")], workspace="w1")
        r.settle()
        assert [i["id"] for i in messages(r, q="car")["items"]] == ["c3-0", "c1-0", "c2-0"]
        assert [i["id"] for i in messages(r, q="car", conv="c1,c2")["items"]] == ["c1-0", "c2-0"]  # a conv list
        assert [i["id"] for i in messages(r, q="car", scope="c3")["items"]] == ["c3-0", "c1-0"]  # the asking chat's workspace: w2 is never seen
        assert messages(r, q="car", scope="nobody")["items"] == []  # a chat the store does not know finds nothing
        assert [i["id"] for i in messages(r, q="car", scope="c3", conv="c1")["items"]] == ["c1-0"]


def test_a_cursor_group_chat_and_hl_stay_the_word_search_byte_for_byte(tmp_path: Path) -> None:
    with rig(tmp_path) as r:
        r.put_chat("c1", [("user", "my car one"), ("user", "my car two"), ("user", "the automobile three")])
        r.settle()
        page = r.store.search_messages("car", limit=1)
        assert r.json("/api/search/messages?q=car&limit=1") != page  # the first page is fused
        cursor = page["nextCursor"]
        assert cursor and r.json("/api/search/messages?" + urlencode({"q": "car", "limit": "1", "cursor": cursor})) == r.store.search_messages("car", limit=1, cursor=cursor)
        assert r.json("/api/search/messages?q=car&group=chat") == r.store.search_chats("car")
        assert r.json("/api/search/messages?q=car&group=chat&kind=message") == r.store.search_chats("car", messages_only=True)
        marked = r.json("/api/search/messages?q=car&hl=1&limit=2&group=message")  # hl=1 is words only (owner decision): not fused, so the dense-only "automobile" hit is not there
        assert marked == r.store.search_messages("car", limit=2, marks=("\x02", "\x03")) and marked["items"][0]["snippet"].count("\x02") == 1
        assert [i["id"] for i in r.json("/api/search/messages?q=car&limit=3")["items"]][:3] != [i["id"] for i in marked["items"]]  # the same question without hl is fused


def test_the_notebook_route_fuses_and_a_page_found_by_meaning_alone_has_the_normal_shape(tmp_path: Path) -> None:
    with rig(tmp_path) as r:
        r.put_chat("c1", CAR_CHAT)
        r.settle()
        words = r.notebook.search("c1", "car")
        got = r.json("/api/notebook?conv=c1&what=search&q=car")
    assert [h["page"] for h in words] == [1]
    assert [h["page"] for h in got["found"]] == [1, 2, 3]  # page 3 is about lodging: cosine 0, but the meaning list holds every embedded page of the chat
    assert got["found"][0] == {"page": 1, "score": round(2 / (RRF_K + 1), 6), "snippet": words[0]["snippet"]}
    assert got["found"][1] == {"page": 2, "score": round(1 / (RRF_K + 2), 6), "snippet": "the automobile was serviced yesterday it runs well now"}
    assert list(got["found"][1]) == ["page", "score", "snippet"] and set(got) == {"found", "episodes"}


def test_a_page_ts_is_the_page_number_so_no_message_time_filter_ever_touches_pages(tmp_path: Path) -> None:
    """The message scope is a time; a page's `ts` is its number. The notebook route has no time scope, and a page whose number is below any `from` still ranks."""
    with rig(tmp_path) as r:
        r.put_chat("c1", CAR_CHAT, first_ts=5_000_000)
        r.settle()
        assert [h["page"] for h in r.json("/api/notebook?conv=c1&what=search&q=car")["found"]][:2] == [1, 2]
        assert [i["id"] for i in messages(r, q="car", **{"from": "5000000"})["items"]][:2] == ["c1-0", "c1-2"]


def test_the_notebook_reads_that_are_not_a_search_have_no_new_field(tmp_path: Path) -> None:
    with rig(tmp_path) as r:
        r.put_chat("c1", CAR_CHAT)
        r.settle()
        assert set(r.json("/api/notebook?conv=c1&what=index")) == {"index"}
        assert set(r.json("/api/notebook?conv=c1&what=page&page=1")) == {"page"}
        assert set(r.json("/api/notebook?conv=c1&what=resume")) == {"resume"}


def test_dense_ties_go_by_chat_then_time_then_id(tmp_path: Path) -> None:
    with rig(tmp_path) as r:
        r.put_chat("cb", [("user", "a vehicle")], first_ts=1000)
        r.put_chat("ca", [("user", "a vehicle too")], first_ts=3000)
        r.put_chat("cc", [("user", "an automobile")], first_ts=2000)
        r.settle()
        assert [i["id"] for i in messages(r, q="car")["items"]] == ["ca-0", "cb-0", "cc-0"]  # (conv, ts, id), as the benchmark reads them


def test_depth_is_fifty(tmp_path: Path) -> None:
    """60 messages that mean car and no word hit: only the first 50 of the meaning list are fused, whatever the limit."""
    with rig(tmp_path) as r:
        r.put_chat("c1", [("user", f"vehicle number {n}") for n in range(60)])
        r.settle()
        assert len(messages(r, q="car", limit="100")["items"]) == FUSE_DEPTH


def test_a_failing_embedder_answers_the_word_search_alone_and_logs_once(tmp_path: Path) -> None:
    embedder = TopicEmbedder()
    with rig(tmp_path, embedder=embedder) as r:
        r.put_chat("c1", CAR_CHAT)
        r.settle()
        fused = r.get("/api/search/messages?q=car")[1]
        embedder.fail = "the embedding model file is missing"
        for _ in range(3):
            code, raw = r.get("/api/search/messages?q=car")
            assert code == 200 and json.loads(raw) == r.store.search_messages("car")
            assert raw != fused  # the first answer was fused
        assert json.loads(r.get("/api/notebook?conv=c1&what=search&q=car")[1])["found"] == r.notebook.search("c1", "car")
        assert [line for line in r.log if "hybrid search off for this query" in line] == ["chatstore: hybrid search off for this query (the embedding model file is missing); words only"]


def test_a_bug_on_the_meaning_side_never_reaches_the_route(tmp_path: Path) -> None:
    embedder = TopicEmbedder()
    with rig(tmp_path, embedder=embedder) as r:
        r.put_chat("c1", [("user", "the secret car word")])
        r.settle()
        embedder.boom = True
        code, raw = r.get("/api/search/messages?q=car")
        assert code == 200 and json.loads(raw) == r.store.search_messages("car")
        assert not any("secret" in line for line in r.log)  # only the class of the error is logged, never the question


def test_a_failure_in_the_routes_own_wiring_falls_back_too(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    def broken(text: str, limit: int = 160) -> str:
        raise KeyError(text)

    with rig(tmp_path) as r:
        r.put_chat("c1", CAR_CHAT)
        r.settle()
        monkeypatch.setattr(hybrid_routes, "one_line", broken)  # the dense-only snippet: code that hybrid_search.py does not wrap
        code, raw = r.get("/api/search/messages?q=car")
        assert code == 200 and json.loads(raw) == r.store.search_messages("car")
        code, raw = r.get("/api/notebook?conv=c1&what=search&q=car")
        assert code == 200 and json.loads(raw)["found"] == r.notebook.search("c1", "car")
        assert not any("secret" in line or "automobile" in line for line in r.log)


def test_an_empty_meaning_index_still_fuses_the_word_list_like_the_proxy(tmp_path: Path) -> None:
    """Nothing embedded yet (the backfill has not run) but the model answers: the proxy still rewrites (score 1/(k+rank), no cursor), so the product does the same."""
    embedder = TopicEmbedder()
    embedder.fail_documents = True
    with rig(tmp_path, embedder=embedder) as r:
        r.put_chat("c1", [("user", "my car one"), ("user", "my car two")])
        got = messages(r, q="car", limit="1")
        assert got["nextCursor"] is None and got["hasMore"] is False
        assert [i["score"] for i in got["items"]] == [round(1 / (RRF_K + 1), 6)]


def test_private_chats_are_never_a_meaning_hit(tmp_path: Path) -> None:
    from chatstore.notebook import PRIVATE_PREF

    with rig(tmp_path) as r:
        r.put_chat("c1", [("user", "my car in the open")])
        r.put_chat("cp", [("user", "the automobile that is private")])
        r.settle()
        assert [i["id"] for i in messages(r, q="car")["items"]] == ["c1-0", "cp-0"]
        r.prefs[PRIVATE_PREF] = json.dumps(["cp"])
        r.idx.refresh()
        assert r.store._db.execute("SELECT COUNT(*) FROM msg_vecs WHERE conv='cp'").fetchone()[0] == 0
        assert [i["id"] for i in messages(r, q="car")["items"]] == ["c1-0"]
        # a vector that is still there for a private chat (a race) is never read out as a hit
        r.store._db.execute("INSERT INTO msg_vecs(mid, piece, conv, ts, textsha, vec, code) SELECT 'cp-0', 0, 'cp', 1000, 'x', vec, code FROM msg_vecs WHERE mid='c1-0'")
        assert [i["id"] for i in messages(r, q="car")["items"]] == ["c1-0"]


def test_a_question_that_takes_more_than_two_seconds_to_embed_answers_the_word_search(tmp_path: Path) -> None:
    """The real LlamaEmbedder with a fake clock: documents embed at once, then the model gets slow (3 s a question). Both routes answer the word search, byte for byte."""
    clock = FakeClock()
    slow = [False]

    def post(url: str, body: dict[str, object], timeout: float) -> object:
        texts = body["input"]
        assert isinstance(texts, list)
        if slow[0]:
            clock.advance(3.0)
        return {"data": [{"index": i, "embedding": list(topic_vector(str(t)))} for i, t in enumerate(texts)]}

    embedder = LlamaEmbedder(FixedServer("http://127.0.0.1:53998"), post=post, clock=clock)
    with rig(tmp_path, make=lambda: embedder) as r:
        r.put_chat("c1", CAR_CHAT)
        r.settle()
        assert r.get("/api/search/messages?q=car")[1] != json.dumps(r.store.search_messages("car")).encode()  # fast: fused
        slow[0] = True
        code, raw = r.get("/api/search/messages?q=automobile")  # a question that is not in the embedder's cache
        assert code == 200 and raw == json.dumps(r.store.search_messages("automobile")).encode()
        code, raw = r.get("/api/notebook?conv=c1&what=search&q=vehicle")
        assert code == 200 and json.loads(raw)["found"] == r.notebook.search("c1", "vehicle")
        assert any("took 3.0 s to embed" in line for line in r.log)


def test_a_word_hit_and_a_meaning_hit_with_the_same_fused_score_keep_the_word_hit_first_on_messages(tmp_path: Path) -> None:
    """The proxy's tie order for messages is the word list first (`list(dict.fromkeys([*fts, *dense]))`), not the sorted keys: "ca-0" sorts before "cz-0" but loses the tie."""
    embedder = TopicEmbedder()
    with rig(tmp_path, embedder=embedder) as r:
        r.put_chat("ca", [("user", "the automobile")])
        r.settle()
        embedder.fail_documents = True  # the next message is never embedded: it is a word hit with no meaning rank
        r.put_chat("cz", [("user", "my car")])
        got = messages(r, q="car")["items"]
    assert [i["id"] for i in got] == ["cz-0", "ca-0"] and got[0]["score"] == got[1]["score"] == round(1 / (RRF_K + 1), 6)


def test_the_same_tie_on_pages_goes_to_the_lower_page_number(tmp_path: Path) -> None:
    """The proxy's tie order for pages is the sorted keys (zero-padded page numbers): page 1 (meaning only) beats page 2 (word hit only) at the same score."""
    embedder = TopicEmbedder()
    with rig(tmp_path, embedder=embedder) as r:
        r.put_chat("c1", [("user", "the automobile"), ("assistant", "ok")])
        r.settle()
        embedder.fail_documents = True
        r.notebook.sync("c1", [{"id": "c1-2", "role": "user", "content": "my car", "timestamp": 1002}, {"id": "c1-3", "role": "assistant", "content": "fine", "timestamp": 1003}])
        got = r.json("/api/notebook?conv=c1&what=search&q=car")["found"]
    assert [h["page"] for h in got] == [1, 2] and got[0]["score"] == got[1]["score"] == round(1 / (RRF_K + 1), 6)


@pytest.mark.parametrize("q", ["", "%20%20", "%22", "%22%22%20%27", "%2A"])
def test_a_question_without_searchable_words_gets_the_word_searchs_empty_reply_like_off(tmp_path: Path, q: str) -> None:
    with rig(tmp_path) as r:
        r.put_chat("c1", CAR_CHAT)
        r.settle()
        status, raw = r.get(f"/api/search/messages?q={q}")
        assert status == 200 and json.loads(raw)["items"] == []
        assert json.loads(raw) == r.store.search_messages(unquote(q))


def test_a_meaning_hit_of_a_private_chat_is_dropped_before_the_cut_so_the_page_stays_full(tmp_path: Path) -> None:
    from chatstore.notebook import PRIVATE_PREF

    with rig(tmp_path) as r:
        r.put_chat("c1", [("user", "a vehicle"), ("user", "an automobile"), ("user", "a lodging")])
        r.put_chat("c2", [("user", "a vehicle too"), ("user", "my railway")])
        r.settle()
        r.prefs[PRIVATE_PREF] = json.dumps(["c2"])
        r.idx.refresh()
        for mid in ("c2-0", "c2-1"):  # stale vectors of the chat that became private (a race), as close to the question as the open chat's own
            r.store._db.execute("INSERT INTO msg_vecs(mid, piece, conv, ts, textsha, vec, code) SELECT ?, 0, 'c2', 1000, 'x', vec, code FROM msg_vecs WHERE mid='c1-0'", (mid,))
        ids = [i["id"] for i in messages(r, q="car", limit="3")["items"]]
    assert ids == ["c1-0", "c1-1", "c1-2"]  # the two stale hits sit between c1-1 and c1-2; cut first, the page would hold only two
