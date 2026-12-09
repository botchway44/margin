"""The notebook: every message written once, one page per turn, an index, page reads and a word search."""

import json
import threading
import urllib.request
from pathlib import Path

import pytest

from chatstore.chatdirs import ChatDirs
from chatstore.db import Store
from chatstore.notebook import PRIVATE_PREF, Notebook, NotebookError
from chatstore.privacy import PRIVATE_MARK
from chatstore.prefs import Prefs
from chatstore.server import make_server


def msgs():
    calls = json.dumps([{"function": {"name": "sandbox_run", "arguments": "{\"command\": \"ls\"}"}}])
    return [
        {"id": "m1", "role": "user", "content": "What is the capital of Ghana?", "timestamp": 1_700_000_000_000},
        {"id": "m2", "role": "assistant", "content": "Accra.", "reasoning": "The capital is Accra.", "timestamp": 1_700_000_001_000},
        {"id": "m3", "role": "user", "content": "List the files in /work", "timestamp": 1_700_000_002_000},
        {"id": "m4", "role": "assistant", "content": "", "toolCalls": calls, "timestamp": 1_700_000_003_000},
        {"id": "m5", "role": "tool", "content": "nums.txt\nreport.md", "toolCallId": "c1", "timestamp": 1_700_000_004_000},
        {"id": "m6", "role": "assistant", "content": "Two files: nums.txt and report.md.", "timestamp": 1_700_000_005_000},
    ]


def test_turns_become_pages_and_the_log_only_grows(tmp_path: Path) -> None:
    nb = Notebook(ChatDirs.at(tmp_path))
    assert nb.sync("c-1", msgs()[:2]) == {"added": 2, "pages": 1}
    assert nb.sync("c-1", msgs()) == {"added": 4, "pages": 2}  # the first two are not written twice
    assert nb.sync("c-1", msgs()) == {"added": 0, "pages": 2}
    log = (tmp_path / "chats" / "c-1" / "notebook" / "log.jsonl").read_text().splitlines()
    assert [json.loads(l)["id"] for l in log] == ["m1", "m2", "m3", "m4", "m5", "m6"]
    page1 = nb.page("c-1", 1)
    assert "capital of Ghana" in page1 and "## Thinking" in page1 and "Accra" in page1
    page2 = nb.page("c-1", "2")
    assert "## Tool call: sandbox_run" in page2 and "nums.txt" in page2
    index = nb.index("c-1")
    assert "1 |" in index and "capital of Ghana" in index and "2 |" in index and "sandbox_run" in index


def test_search_finds_pages_with_every_word(tmp_path: Path) -> None:
    nb = Notebook(ChatDirs.at(tmp_path))
    nb.sync("c-1", msgs())
    assert [f["page"] for f in nb.search("c-1", "ACCRA")] == [1]
    assert [f["page"] for f in nb.search("c-1", "report nums")] == [2]
    assert nb.search("c-1", "nowhere") == []


@pytest.mark.parametrize("conv", ["../x", "", "a/b", None])
def test_refuses_bad_chat_ids(tmp_path: Path, conv: object) -> None:
    with pytest.raises(NotebookError):
        Notebook(ChatDirs.at(tmp_path)).index(conv)


def test_a_missing_page_and_a_long_message(tmp_path: Path) -> None:
    nb = Notebook(ChatDirs.at(tmp_path))
    nb.sync("c-1", [{"id": "x", "role": "user", "content": "y" * 100_001}])
    assert "page cut at 60000 characters" in nb.page("c-1", 1)  # the log keeps 100,000 (limits.MESSAGE_CHARS); one page read returns 60,000
    assert "more characters not kept" in (tmp_path / "chats" / "c-1" / "notebook" / "log.jsonl").read_text()
    with pytest.raises(NotebookError):
        nb.page("c-1", 7)


def test_over_http(tmp_path: Path) -> None:
    server = make_server(Store(str(tmp_path / "c.db")), 0, notebook=Notebook(ChatDirs.at(tmp_path / "nb")))
    threading.Thread(target=server.serve_forever, daemon=True).start()
    base = f"http://127.0.0.1:{server.server_port}"
    try:
        req = urllib.request.Request(base + "/api/notebook/sync", json.dumps({"conv": "c-1", "messages": msgs()}).encode(), {"content-type": "application/json"})
        assert json.load(urllib.request.urlopen(req))["added"] == 6
        assert "capital" in json.load(urllib.request.urlopen(base + "/api/notebook?conv=c-1&what=index"))["index"]
        assert "Accra" in json.load(urllib.request.urlopen(base + "/api/notebook?conv=c-1&what=page&page=1"))["page"]
        assert json.load(urllib.request.urlopen(base + "/api/notebook?conv=c-1&what=search&q=report"))["found"][0]["page"] == 2
    finally:
        server.shutdown()


# ---- mail and calendar text stays out when asked ----------------------------------------------------------------
def google_msgs():
    calls = json.dumps([{"id": "g1", "function": {"name": "gmail_read", "arguments": "{\"account\": \"a@x.com\", \"id\": \"m9\"}"}},
                        {"id": "s1", "function": {"name": "sandbox_run", "arguments": "{\"command\": \"ls\"}"}}])
    return [
        {"id": "u1", "role": "user", "content": "Read my latest mail", "timestamp": 1_700_000_000_000},
        {"id": "a1", "role": "assistant", "content": "", "toolCalls": calls, "timestamp": 1_700_000_001_000},
        {"id": "t1", "role": "tool", "content": "SECRET-MAIL-BODY from boss", "toolCallId": "g1", "timestamp": 1_700_000_002_000},
        {"id": "t2", "role": "tool", "content": "nums.txt", "toolCallId": "s1", "timestamp": 1_700_000_003_000},
    ]


def test_google_text_is_replaced_by_default_in_the_log_and_the_pages(tmp_path: Path) -> None:
    nb = Notebook(ChatDirs.at(tmp_path))
    nb.sync("c-1", google_msgs()[:2])
    nb.sync("c-1", google_msgs())  # the result arrives in a later sync: the call was found in the log
    everything = (tmp_path / "chats" / "c-1" / "notebook" / "log.jsonl").read_text() + nb.page("c-1", 1) + nb.index("c-1")
    assert "SECRET-MAIL-BODY" not in everything and "m9" not in everything
    assert PRIVATE_MARK in nb.page("c-1", 1)
    assert "nums.txt" in nb.page("c-1", 1)  # other tools are kept as before
    assert "## Tool call: gmail_read" in nb.page("c-1", 1) and "gmail_read" in nb.index("c-1")


def test_google_text_is_kept_when_the_setting_is_off(tmp_path: Path) -> None:
    nb = Notebook(ChatDirs.at(tmp_path), keep_private=lambda: False)
    nb.sync("c-1", google_msgs())
    assert "SECRET-MAIL-BODY" in nb.page("c-1", 1) and "m9" in nb.page("c-1", 1)


def test_the_store_reads_the_setting_from_the_prefs_file_key(tmp_path: Path) -> None:
    from chatstore.notebook import KEEP_MAIL_PREF
    from chatstore.prefs import Prefs

    assert KEEP_MAIL_PREF == "Margin.keepMailOutOfNotebook"
    prefs = Prefs(tmp_path / "prefs.json")
    on = lambda: prefs.all().get(KEEP_MAIL_PREF) != "0"
    nb = Notebook(ChatDirs.at(tmp_path / "nb"), keep_private=on)
    assert on() is True
    prefs.set(KEEP_MAIL_PREF, "0")
    nb.sync("c-1", google_msgs())
    assert "SECRET-MAIL-BODY" in nb.page("c-1", 1)
    prefs.set(KEEP_MAIL_PREF, "1")
    assert on() is True


def _turns(*pairs: tuple[str, str]) -> list[dict]:
    out = []
    for i, (ask, answer) in enumerate(pairs):
        out.append({"id": f"u{i}", "role": "user", "content": ask, "timestamp": 1_700_000_000_000 + i * 2000})
        out.append({"id": f"a{i}", "role": "assistant", "content": answer, "timestamp": 1_700_000_001_000 + i * 2000})
    return out


def test_ranked_search_orders_by_relevance_and_handles_plurals(tmp_path: Path) -> None:
    nb = Notebook(ChatDirs.at(tmp_path))
    nb.sync("c-1", _turns(
        ("tell me about apples and oranges and pears", "Fruit is healthy."),
        ("the garden has many apples", "Apples grow on trees. Apples are red."),
        ("what about the zebrafish tank", "It holds zebrafish and an apple."),
        ("weather today", "Sunny."),
    ))
    found = nb.search("c-1", "apples")
    assert found[0]["page"] == 2 and [f["page"] for f in found] == [2, 1, 3]  # plural and singular both match, most apples first
    assert all("score" in f and f["score"] > 0 for f in found)
    assert nb.search("c-1", "apple")[0]["page"] == 2
    # a rare word beats a common one
    assert nb.search("c-1", "apples zebrafish")[0]["page"] == 3
    # the person's own words weigh more than the same word in an answer
    nb.sync("c-2", _turns(("hello", "The mango is ripe."), ("the mango plan", "ok")))
    assert nb.search("c-2", "mango")[0]["page"] == 2
    # a snippet is centred on the match, not the page start
    nb.sync("c-3", [{"id": "u", "role": "user", "content": "filler " * 80 + "the launch code is MANGO-17 today " + "tail " * 60}])
    assert "MANGO-17" in nb.search("c-3", "launch code")[0]["snippet"]
    assert len(nb.search("c-1", "apples", limit=2)) == 2


def test_search_falls_back_to_every_word_as_typed(tmp_path: Path) -> None:
    nb = Notebook(ChatDirs.at(tmp_path))
    nb.sync("c-1", msgs())
    assert [f["page"] for f in nb.search("c-1", "ums.tx")] == [2]  # a part of a file name: ranking has no word, the fallback has
    assert nb.search("c-1", "nowhere") == []


def test_summaries_sit_beside_pages_and_show_in_the_index(tmp_path: Path) -> None:
    nb = Notebook(ChatDirs.at(tmp_path))
    nb.sync("c-1", _turns(("one", "a"), ("two", "b"), ("three", "c"), ("four", "d")))
    seen: list[str] = []

    def fake(text: str) -> str:
        seen.append(text)
        return "word " * 100

    assert nb.summarize_pending("c-1", fake, 2) == {"summarized": 2, "pending": 1, "failed": False}  # pages 1,2; 3 pending; 4 is the latest
    assert (tmp_path / "chats" / "c-1" / "notebook" / "pages" / "0001.summary.txt").read_text().split() == ["word"] * 60
    assert "# Page 1" in nb.page("c-1", 1) and "word word" not in nb.page("c-1", 1)
    index = nb.index("c-1").splitlines()
    assert index[4].startswith("→ word") and not index[7].startswith("→") and len(seen) == 2
    assert nb.summarize_pending("c-1", fake, 3) == {"summarized": 1, "pending": 0, "failed": False}
    assert nb.summarize_pending("c-1", fake, 3)["summarized"] == 0
    nb.sync("c-1", _turns(*[("x", "y")] * 4)[:0])  # no-op sync keeps summaries


def test_summarizer_input_is_capped_and_one_failure_stops_the_run(tmp_path: Path) -> None:
    nb = Notebook(ChatDirs.at(tmp_path))
    nb.sync("c-1", [{"id": "u1", "role": "user", "content": "z" * 15_000}, {"id": "u2", "role": "user", "content": "b"}, {"id": "u3", "role": "user", "content": "c"}])
    lengths: list[int] = []

    def boom(text: str) -> str:
        lengths.append(len(text))
        raise RuntimeError("model down")

    assert nb.summarize_pending("c-1", boom, 3) == {"summarized": 0, "pending": 2, "failed": True}
    assert lengths == [6000]  # capped, and it did not go on to page 2
    assert not list((tmp_path / "chats" / "c-1" / "notebook" / "pages").glob("*.summary.txt"))
    assert nb.summarize_pending("c-1", lambda t: "  ", 3)["failed"] is True  # an empty summary is a failure too


def test_resume_is_built_from_the_log_without_a_model(tmp_path: Path) -> None:
    nb = Notebook(ChatDirs.at(tmp_path))
    assert "empty" in nb.resume("c-1")
    nb.sync("c-1", _turns(*[(f"request number {i} " + "long " * 100, f"answer {i}") for i in range(10)]) + msgs()[3:])
    text = nb.resume("c-1", [{"status": "todo", "title": "Write the report", "note": ""}, {"status": "done", "title": "OLDTASK"}, {"status": "input", "title": "Which year?", "note": "need it"}])
    assert len(text) <= 6000
    assert text.count("- (page") == 3 and "request number 9" in text and "(page 7) request number 6" not in text
    assert "sandbox_run x1" in text and "Two files" in text
    assert "[todo] Write the report" in text and "[input] Which year?" in text and "OLDTASK" not in text
    assert text.count("\n11 |") + text.count("\n4 |") >= 1 and "notebook_read" in text
    assert len([l for l in text.splitlines() if l[:2].strip().isdigit() and " | " in l]) == 8
    assert len(nb.resume("c-1", [{"status": "todo", "title": "t" * 100}] * 50)) <= 6000


def test_private_chats_keep_the_order_but_not_the_words(tmp_path: Path) -> None:
    prefs = Prefs(tmp_path / "prefs.json")
    nb = Notebook(ChatDirs.at(tmp_path / "nb"), prefs)
    prefs.set(PRIVATE_PREF, json.dumps(["c-secret"]))
    nb.sync("c-secret", msgs())
    nb.sync("c-open", msgs())
    log = (tmp_path / "nb" / "chats" / "c-secret" / "notebook" / "log.jsonl").read_text()
    assert "Accra" not in log and "nums.txt" not in log and log.count("\n") == 6
    assert "Accra" not in nb.page("c-secret", 1) and "(kept private)" in nb.index("c-secret")
    assert nb.search("c-secret", "Accra") == [] and "Accra" in nb.page("c-open", 1)
    prefs.set(PRIVATE_PREF, "[]")  # switched off: later messages are written
    nb.sync("c-secret", [{"id": "n1", "role": "user", "content": "now public words"}])
    assert "now public words" in nb.page("c-secret", 3)


def test_resume_and_summarize_over_http(tmp_path: Path) -> None:
    busy = {"v": False}
    server = make_server(Store(str(tmp_path / "c.db")), 0, notebook=Notebook(ChatDirs.at(tmp_path / "nb")), notebook_summarizer=lambda t: "short summary", model_idle=lambda: not busy["v"])
    threading.Thread(target=server.serve_forever, daemon=True).start()
    base = f"http://127.0.0.1:{server.server_port}"

    def post(path: str, body: dict) -> dict:
        return json.load(urllib.request.urlopen(urllib.request.Request(base + path, json.dumps(body).encode(), {"content-type": "application/json"})))

    try:
        post("/api/notebook/sync", {"conv": "c-1", "messages": _turns(("a", "1"), ("b", "2"), ("c", "3"), ("d", "4"), ("e", "5"))})
        assert "Where we were" in json.load(urllib.request.urlopen(base + "/api/notebook?conv=c-1&what=resume"))["resume"]
        assert post("/api/notebook/summarize", {"conv": "c-1"}) == {"summarized": 3, "pending": 1, "failed": False}
        busy["v"] = True
        assert post("/api/notebook/summarize", {"conv": "c-1"})["summarized"] == 0
        assert "short summary" in json.load(urllib.request.urlopen(base + "/api/notebook?conv=c-1&what=index"))["index"]
    finally:
        server.shutdown()
