import json
import threading
import urllib.error
import urllib.request
from pathlib import Path

import pytest

from chatstore.chatdirs import ChatDirs
from chatstore.db import Store
from chatstore.server import make_server


def call(server, body, content_type="application/json"):
    req = urllib.request.Request(f"http://127.0.0.1:{server.server_port}/api/chatfolder", data=json.dumps(body).encode(), headers={"content-type": content_type})
    with urllib.request.urlopen(req) as r:
        return r.status, json.load(r)


def test_each_chat_gets_its_own_folder_and_the_same_chat_the_same_one(tmp_path: Path):
    server = make_server(Store(":memory:"), chat_dirs=ChatDirs.at(tmp_path))
    threading.Thread(target=server.serve_forever, daemon=True).start()
    try:
        a = call(server, {"convId": "chat-a"})[1]["path"]
        b = call(server, {"convId": "chat-b"})[1]["path"]
        assert a != b and Path(a).is_dir() and Path(b).is_dir()
        assert call(server, {"convId": "chat-a"})[1]["path"] == a
        assert Path(a) == (tmp_path / "chats" / "chat-a" / "work").resolve()  # work/ inside the chat's own folder
        (Path(a) / "mine.txt").write_text("x")
        assert call(server, {"convId": "chat-a"})[1]["path"] == a and (Path(a) / "mine.txt").exists()  # nothing is wiped
        for bad in ("../x", "a/b", "", "x" * 200):
            with pytest.raises(urllib.error.HTTPError) as e:
                call(server, {"convId": bad})
            assert e.value.code == 400
        assert not (tmp_path / "x").exists()
        with pytest.raises(urllib.error.HTTPError) as e:
            call(server, {"convId": "chat-a"}, content_type="text/plain")
        assert e.value.code == 415
    finally:
        server.shutdown()


def test_disabled_without_a_folder_configured():
    server = make_server(Store(":memory:"))
    threading.Thread(target=server.serve_forever, daemon=True).start()
    try:
        with pytest.raises(urllib.error.HTTPError) as e:
            call(server, {"convId": "chat-a"})
        assert e.value.code == 404
    finally:
        server.shutdown()
