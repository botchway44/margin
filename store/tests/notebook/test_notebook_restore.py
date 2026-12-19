"""W5 / D11: a lost or short notebook log is rebuilt from the chat's messages in chats.db, every message, in order, through Notebook.sync only."""

from __future__ import annotations

import json
import shutil
import threading
import urllib.error
import urllib.request
from pathlib import Path

import pytest

from chatstore.chatdirs import ChatDirs
from chatstore.db import Store
from chatstore.notebook import PRIVATE_PREF, Notebook
from chatstore.notebook_restore import restore, stored_messages
from chatstore.prefs import Prefs
from chatstore.server import make_server

CONV = "c-1"


def fill(store: Store, count: int, conv: str = CONV) -> list[dict]:
    rows = [{"id": "root", "convId": conv, "timestamp": 0, "role": "system", "type": "root", "parent": None, "content": ""}]
    for i in range(count):
        rows.append({"id": f"m{i:04d}", "convId": conv, "timestamp": 1000 + i, "role": "user" if i % 2 == 0 else "assistant", "type": "text", "parent": "root",
                     "content": f"message {i}", **({"reasoningContent": f"thought {i}"} if i % 2 else {})})
    store.put("messages", rows)
    return rows


class Served:
    def __init__(self, tmp_path: Path, count: int) -> None:
        self.store = Store(str(tmp_path / "chats.db"))
        self.dirs = ChatDirs.at(tmp_path / "data")
        self.prefs = Prefs(tmp_path / "prefs.json")
        self.nb = Notebook(self.dirs, self.prefs)
        fill(self.store, count)
        self.server = make_server(self.store, 0, notebook=self.nb, chat_dirs=self.dirs, prefs=self.prefs)
        threading.Thread(target=self.server.serve_forever, daemon=True).start()
        self.base = f"http://127.0.0.1:{self.server.server_port}"

    def call(self, path: str, body: dict | None = None) -> dict:
        req = urllib.request.Request(self.base + path, data=None if body is None else json.dumps(body).encode(), headers={"content-type": "application/json"} if body is not None else {})
        with urllib.request.urlopen(req) as response:
            return json.load(response)

    def log(self) -> list[dict]:
        return [json.loads(line) for line in (self.dirs.notebook(CONV) / "log.jsonl").read_text().splitlines()]


@pytest.fixture
def s(tmp_path: Path):
    served = Served(tmp_path, 450)
    yield served
    served.server.shutdown()


def test_the_messages_come_out_of_the_database_as_the_notebook_takes_them(s: Served):
    found = stored_messages(s.store, CONV)
    assert len(found) == 450 and [m["id"] for m in found] == [f"m{i:04d}" for i in range(450)]  # the root row is not a notebook entry; time order
    assert found[1]["reasoning"] == "thought 1" and found[0]["reasoning"] is None


def test_a_deleted_notebook_log_is_rebuilt_with_every_message(s: Served):
    s.call("/api/notebook/sync", {"conv": CONV, "messages": []})
    shutil.rmtree(s.dirs.notebook(CONV))  # the whole notebook folder is lost
    answer = s.call(f"/api/notebook?conv={CONV}&what=index")  # the first read rebuilds it
    log = s.log()
    assert len(log) == s.store.count_messages(CONV, ("user", "assistant", "tool")) == 450
    assert [e["id"] for e in log] == [f"m{i:04d}" for i in range(450)]
    assert answer["index"].count("\n") >= 100  # a page per turn, from the rebuilt log
    assert (s.dirs.notebook(CONV) / "pages" / "0001.md").is_file()


def test_the_page_sends_only_the_latest_200_and_the_rest_still_comes_from_the_database(s: Served):
    latest = [{"id": f"m{i:04d}", "role": "user" if i % 2 == 0 else "assistant", "content": f"message {i}", "timestamp": 1000 + i} for i in range(250, 450)]
    s.call("/api/notebook/sync", {"conv": CONV, "messages": latest})
    log = s.log()
    assert len(log) == 450 and [e["id"] for e in log] == [f"m{i:04d}" for i in range(450)]  # the older 250 were put back in front, in order
    aside = list(s.dirs.notebook(CONV).glob("log.before-rebuild-*.jsonl"))
    assert len(aside) == 1 and len(aside[0].read_text().splitlines()) == 200  # the short log is kept, never deleted


def test_a_whole_log_is_left_alone(s: Served):
    s.call("/api/notebook/rebuild", {"conv": CONV})
    before = (s.dirs.notebook(CONV) / "log.jsonl").read_bytes()
    answer = s.call("/api/notebook/rebuild", {"conv": CONV})
    assert answer == {"rebuilt": False, "expected": 450, "written": 450}
    assert (s.dirs.notebook(CONV) / "log.jsonl").read_bytes() == before and not list(s.dirs.notebook(CONV).glob("log.before-rebuild-*"))


def test_a_log_with_the_deleted_part_of_a_chat_is_not_rebuilt_smaller(s: Served):
    s.call("/api/notebook/rebuild", {"conv": CONV})
    s.store.delete("messages", ["m0000", "m0001"])  # fewer messages in the database than the log has
    assert s.call("/api/notebook/rebuild", {"conv": CONV})["rebuilt"] is False and len(s.log()) == 450


def test_a_private_chat_is_rebuilt_with_the_order_and_never_the_words(s: Served):
    s.prefs.set(PRIVATE_PREF, json.dumps([CONV]))
    s.call("/api/notebook/rebuild", {"conv": CONV})
    log = s.log()
    assert len(log) == 450 and all(e.get("private") is True and e["text"] == "" and e["reasoning"] == "" for e in log)
    assert "message 7" not in (s.dirs.notebook(CONV) / "pages" / "0001.md").read_text()


def test_a_private_tool_result_stays_masked_in_a_rebuild(tmp_path: Path):
    store, dirs = Store(":memory:"), ChatDirs.at(tmp_path)
    calls = json.dumps([{"id": "t1", "function": {"name": "mail_read", "arguments": "{}"}}])
    store.put("messages", [{"id": "a1", "convId": CONV, "timestamp": 1, "role": "user", "content": "read my mail"},
                           {"id": "a2", "convId": CONV, "timestamp": 2, "role": "assistant", "content": "", "toolCalls": calls},
                           {"id": "a3", "convId": CONV, "timestamp": 3, "role": "tool", "content": "SECRET-MAIL-BODY", "toolCallId": "t1"}])
    nb = Notebook(dirs, private_tool=lambda name: name == "mail_read")
    assert restore(nb, store, CONV) == {"rebuilt": True, "expected": 3, "written": 3}
    assert "SECRET-MAIL-BODY" not in (dirs.notebook(CONV) / "log.jsonl").read_text()


def test_a_bad_chat_id_is_refused_and_a_chat_with_no_messages_makes_nothing(s: Served):
    with pytest.raises(urllib.error.HTTPError) as error:
        s.call("/api/notebook/rebuild", {"conv": "../x"})
    assert error.value.code == 400
    assert s.call("/api/notebook/rebuild", {"conv": "empty-chat"}) == {"rebuilt": False, "expected": 0, "written": 0}
