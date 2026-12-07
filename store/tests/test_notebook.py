"""The notebook: every message written once, one page per turn, an index, page reads and a word search."""

import json
import threading
import urllib.request
from pathlib import Path

import pytest

from chatstore.db import Store
from chatstore.notebook import Notebook, NotebookError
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
    nb = Notebook(tmp_path)
    assert nb.sync("c-1", msgs()[:2]) == {"added": 2, "pages": 1}
    assert nb.sync("c-1", msgs()) == {"added": 4, "pages": 2}  # the first two are not written twice
    assert nb.sync("c-1", msgs()) == {"added": 0, "pages": 2}
    log = (tmp_path / "c-1" / "log.jsonl").read_text().splitlines()
    assert [json.loads(l)["id"] for l in log] == ["m1", "m2", "m3", "m4", "m5", "m6"]
    page1 = nb.page("c-1", 1)
    assert "capital of Ghana" in page1 and "## Thinking" in page1 and "Accra" in page1
    page2 = nb.page("c-1", "2")
    assert "## Tool call: sandbox_run" in page2 and "nums.txt" in page2
    index = nb.index("c-1")
    assert "1 |" in index and "capital of Ghana" in index and "2 |" in index and "sandbox_run" in index


def test_search_finds_pages_with_every_word(tmp_path: Path) -> None:
    nb = Notebook(tmp_path)
    nb.sync("c-1", msgs())
    assert [f["page"] for f in nb.search("c-1", "ACCRA")] == [1]
    assert [f["page"] for f in nb.search("c-1", "report nums")] == [2]
    assert nb.search("c-1", "nowhere") == []


@pytest.mark.parametrize("conv", ["../x", "", "a/b", None])
def test_refuses_bad_chat_ids(tmp_path: Path, conv: object) -> None:
    with pytest.raises(NotebookError):
        Notebook(tmp_path).index(conv)


def test_a_missing_page_and_a_long_message(tmp_path: Path) -> None:
    nb = Notebook(tmp_path)
    nb.sync("c-1", [{"id": "x", "role": "user", "content": "y" * 30_000}])
    assert "more characters not kept" in nb.page("c-1", 1)
    with pytest.raises(NotebookError):
        nb.page("c-1", 7)


def test_over_http(tmp_path: Path) -> None:
    server = make_server(Store(str(tmp_path / "c.db")), 0, notebook=Notebook(tmp_path / "nb"))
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
    nb = Notebook(tmp_path)
    nb.sync("c-1", google_msgs()[:2])
    nb.sync("c-1", google_msgs())  # the result arrives in a later sync: the call was found in the log
    everything = (tmp_path / "c-1" / "log.jsonl").read_text() + nb.page("c-1", 1) + nb.index("c-1")
    assert "SECRET-MAIL-BODY" not in everything and "m9" not in everything
    assert "(private: from your Google account)" in nb.page("c-1", 1)
    assert "nums.txt" in nb.page("c-1", 1)  # other tools are kept as before
    assert "## Tool call: gmail_read" in nb.page("c-1", 1) and "gmail_read" in nb.index("c-1")


def test_google_text_is_kept_when_the_setting_is_off(tmp_path: Path) -> None:
    nb = Notebook(tmp_path, keep_private=lambda: False)
    nb.sync("c-1", google_msgs())
    assert "SECRET-MAIL-BODY" in nb.page("c-1", 1) and "m9" in nb.page("c-1", 1)


def test_the_store_reads_the_setting_from_the_prefs_file_key(tmp_path: Path) -> None:
    from chatstore.notebook import KEEP_MAIL_PREF
    from chatstore.prefs import Prefs

    assert KEEP_MAIL_PREF == "Margin.keepMailOutOfNotebook"
    prefs = Prefs(tmp_path / "prefs.json")
    on = lambda: prefs.all().get(KEEP_MAIL_PREF) != "0"
    nb = Notebook(tmp_path / "nb", keep_private=on)
    assert on() is True
    prefs.set(KEEP_MAIL_PREF, "0")
    nb.sync("c-1", google_msgs())
    assert "SECRET-MAIL-BODY" in nb.page("c-1", 1)
    prefs.set(KEEP_MAIL_PREF, "1")
    assert on() is True
