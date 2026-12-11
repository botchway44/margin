"""The episode routes (episode_routes.py): the answers and messages no other test reads. Same on the code before and after the routes moved out of server.py."""

import http.client
import json
import shutil
import threading
import time
from pathlib import Path

import pytest

from chatstore import sourcelog
from chatstore.chatdirs import ChatDirs
from chatstore.consolidate import Consolidator
from chatstore.db import Store
from chatstore.notebook import KEEP_MAIL_PREF
from chatstore.prefs import Prefs
from chatstore.server import make_server

from test_consolidate import CONV, fake_claude, make_episodes
from test_privacy import messages as private_messages

BAD_ID = "bad conversation id"
NOT_OBJECT = {"error": "the store hit an unexpected problem"}


@pytest.fixture
def logs(tmp_path: Path):
    sourcelog.configure(tmp_path / "logs")
    yield tmp_path / "logs"
    sourcelog.configure(None)


def serve(**options):
    server = make_server(Store(":memory:"), tree_background=False, **options)
    threading.Thread(target=server.serve_forever, daemon=True).start()
    return server


def call(server, method: str, path: str, raw: bytes | None = None, content_type: str | None = "application/json", length: str | None = None) -> tuple[int, dict]:
    conn = http.client.HTTPConnection("127.0.0.1", server.server_port, timeout=10)
    conn.putrequest(method, path)
    if content_type and method == "POST":
        conn.putheader("content-type", content_type)
    if method == "POST":
        conn.putheader("content-length", length if length is not None else str(len(raw or b"")))
    conn.endheaders(raw if method == "POST" else None)
    reply = conn.getresponse()
    return reply.status, json.loads(reply.read() or b"{}")


def post(server, path: str, body: object, **more) -> tuple[int, dict]:
    return call(server, "POST", path, json.dumps(body).encode(), **more)


# ---- GET /api/episodes -------------------------------------------------------------------------------------------

def test_the_notes_answer_is_usable_false_without_a_chat_folder_or_a_safe_id_and_a_bad_expect_counts_as_zero(tmp_path: Path):
    bare, full = serve(), serve(chat_dirs=ChatDirs.at(tmp_path))
    make_episodes(tmp_path, 2)
    try:
        assert call(bare, "GET", f"/api/episodes?convId={CONV}&expect=1") == (200, {"usable": False})
        assert call(full, "GET", "/api/episodes") == (200, {"usable": False})
        assert call(full, "GET", "/api/episodes?convId=a%2Fb&expect=1") == (200, {"usable": False})
        assert call(full, "GET", f"/api/episodes?convId={CONV}&expect=abc") == call(full, "GET", f"/api/episodes?convId={CONV}&expect=0")
        assert call(full, "GET", f"/api/episodes?convId={CONV}&expect=9") == (200, {"usable": False})  # asks for more episodes than were saved
    finally:
        bare.shutdown(); full.shutdown()


# ---- GET /api/episodes/consolidate -------------------------------------------------------------------------------

def test_the_merge_status_is_all_off_without_a_consolidator_or_for_an_unsafe_id_and_names_the_last_error(tmp_path: Path):
    make_episodes(tmp_path, 2)
    off = serve(chat_dirs=ChatDirs.at(tmp_path))
    failing = serve(chat_dirs=ChatDirs.at(tmp_path), consolidator=Consolidator(ChatDirs.at(tmp_path), fake_claude(tmp_path, fail=True)))
    try:
        gone = {"available": False, "running": False, "error": None}
        assert call(off, "GET", f"/api/episodes/consolidate?convId={CONV}") == (200, gone)
        assert call(failing, "GET", "/api/episodes/consolidate") == (200, gone)
        assert call(failing, "GET", "/api/episodes/consolidate?convId=..%2Fx") == (200, gone)
        status, body = call(failing, "GET", f"/api/episodes/consolidate?convId={CONV}")
        assert status == 200 and body == {"available": shutil.which("claude") is not None, "running": False, "error": None}
        assert post(failing, "/api/episodes/consolidate", {"convId": CONV, "allowExternal": True}) == (202, {"started": True})
        for _ in range(100):
            body = call(failing, "GET", f"/api/episodes/consolidate?convId={CONV}")[1]
            if not body["running"] and body["error"]:
                break
            time.sleep(0.05)
        assert body["running"] is False and isinstance(body["error"], str) and body["error"]
    finally:
        off.shutdown(); failing.shutdown()


# ---- POST /api/episodes/consolidate ------------------------------------------------------------------------------

def test_consolidate_says_why_in_plain_words(tmp_path: Path, monkeypatch: pytest.MonkeyPatch):
    make_episodes(tmp_path, 1)
    off = serve(chat_dirs=ChatDirs.at(tmp_path))
    no_chats = serve(consolidator=Consolidator(ChatDirs.at(tmp_path), fake_claude(tmp_path)))
    on = serve(chat_dirs=ChatDirs.at(tmp_path), consolidator=Consolidator(ChatDirs.at(tmp_path), fake_claude(tmp_path)))
    no_command = serve(chat_dirs=ChatDirs.at(tmp_path), consolidator=Consolidator(ChatDirs.at(tmp_path)))
    try:
        ask = {"convId": CONV, "allowExternal": True}
        assert post(off, "/api/episodes/consolidate", ask) == (404, {"error": "consolidation is not enabled"})
        assert post(no_chats, "/api/episodes/consolidate", ask) == (404, {"error": "consolidation is not enabled"})
        assert post(off, "/api/episodes/consolidate", ask, content_type="text/plain")[0] == 415  # the content type comes first, then "not enabled"
        wrong = {"error": "this sends your chat text to Claude: the request must say allowExternal"}
        assert post(on, "/api/episodes/consolidate", {"convId": CONV}) == (403, wrong)
        assert post(on, "/api/episodes/consolidate", {"convId": CONV, "allowExternal": 1}) == (403, wrong)
        assert post(on, "/api/episodes/consolidate", {"convId": "a/b", "allowExternal": True}) == (400, {"error": f"bad request: {BAD_ID}"})  # the id is checked before the consent
        assert post(on, "/api/episodes/consolidate", {"allowExternal": True}) == (400, {"error": "bad request: 'convId'"})
        status, body = call(on, "POST", "/api/episodes/consolidate", b"not json")
        assert status == 400 and body["error"].startswith("bad request: ")
        assert call(on, "POST", "/api/episodes/consolidate", b"", length="abc") == (400, {"error": "bad request: invalid literal for int() with base 10: 'abc'"})
        assert call(on, "POST", "/api/episodes/consolidate", b"[1]") == (500, NOT_OBJECT)  # not an object: the store's plain 500
        empty = tmp_path / "no-path"
        empty.mkdir()
        monkeypatch.setenv("PATH", str(empty))
        assert post(no_command, "/api/episodes/consolidate", ask) == (404, {"error": "the claude command is not installed"})
        assert post(on, "/api/episodes/consolidate", ask) == (202, {"started": True})  # a stand-in command is set: it does not need claude on the path
    finally:
        for s in (off, no_chats, on, no_command):
            s.shutdown()


# ---- POST /api/episodes ------------------------------------------------------------------------------------------

def test_saving_an_episode_says_why_it_cannot(tmp_path: Path):
    bare, full = serve(), serve(chat_dirs=ChatDirs.at(tmp_path))
    ok = {"convId": CONV, "index": 1, "messages": [], "summary": "s"}
    try:
        assert post(bare, "/api/episodes", ok) == (404, {"error": "episodes are not enabled"})
        assert post(bare, "/api/episodes", ok, content_type="text/plain")[0] == 415  # the content type comes first
        assert post(full, "/api/episodes", {**ok, "messages": "no"}) == (400, {"error": "bad request: messages must be a list"})
        assert post(full, "/api/episodes", {"convId": CONV, "index": 1, "summary": "s"}) == (400, {"error": "bad request: 'messages'"})
        assert post(full, "/api/episodes", {"index": 1, "messages": []}) == (400, {"error": "bad request: 'convId'"})
        assert post(full, "/api/episodes", {"convId": CONV, "messages": []}) == (400, {"error": "bad request: 'index'"})
        assert post(full, "/api/episodes", {**ok, "index": 0})[0] == 400
        assert post(full, "/api/episodes", {**ok, "convId": "a/b"})[0] == 400
        status, body = call(full, "POST", "/api/episodes", b"not json")
        assert status == 400 and body["error"].startswith("bad request: ")
        assert call(full, "POST", "/api/episodes", b"", length="abc") == (400, {"error": "bad request: invalid literal for int() with base 10: 'abc'"})
        assert call(full, "POST", "/api/episodes", b"") == (400, {"error": "bad request: 'messages'"})  # an empty body is {}
        assert call(full, "POST", "/api/episodes", b"[1]") == (500, NOT_OBJECT)
        assert not (tmp_path / "chats" / CONV / "episodes").exists()  # none of those saved anything
    finally:
        bare.shutdown(); full.shutdown()


def test_a_saved_episode_answers_its_paths_and_the_manifest_and_keeps_private_output_out_unless_the_person_turned_that_off(tmp_path: Path):
    prefs = Prefs(tmp_path / "prefs.json")
    server = serve(chat_dirs=ChatDirs.at(tmp_path), prefs=prefs)
    try:
        status, body = post(server, "/api/episodes", {"convId": CONV, "index": 1, "messages": private_messages(), "summary": "s", "title": "t"})
        assert status == 200 and {"transcript", "manifest"} <= set(body)
        text = Path(body["transcript"]).read_text()
        assert "SECRET-CHANNEL-TEXT" not in text  # the default keeps a private tool's output out
        prefs.set(KEEP_MAIL_PREF, "0")
        body = post(server, "/api/episodes", {"convId": CONV, "index": 2, "messages": private_messages(), "summary": "s"})[1]
        assert "SECRET-CHANNEL-TEXT" in Path(body["transcript"]).read_text()  # the person turned the rule off
    finally:
        server.shutdown()


def test_a_tree_that_cannot_be_written_does_not_fail_the_save_and_is_logged(tmp_path: Path, logs: Path):
    server = serve(chat_dirs=ChatDirs.at(tmp_path))
    folder = tmp_path / "chats" / CONV / "episodes"
    folder.mkdir(parents=True)
    (folder / "tree.json").mkdir()  # writing the tree file now fails with an OSError
    try:
        status, body = post(server, "/api/episodes", {"convId": CONV, "index": 1, "messages": [{"role": "user", "content": "hi"}], "summary": "s"})
    finally:
        server.shutdown()
    assert status == 200 and body["manifest"] == "" and Path(body["transcript"]).is_file()
    text = (logs / "memory-tree.log").read_text()
    assert "tree.failed" in text and f"conv={CONV}" in text
