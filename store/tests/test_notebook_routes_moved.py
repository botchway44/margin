"""C-63: the notebook routes moved out of server.py into notebook_routes.py. These pin the answers no other test read (the words of the busy and no-model replies, the unknown-`what` 400)."""

from __future__ import annotations

import json
import threading
import urllib.error
import urllib.request
from collections.abc import Callable
from pathlib import Path

from chatstore.chatdirs import ChatDirs
from chatstore.db import Store
from chatstore.notebook import Notebook
from chatstore.server import make_server


def serve(tmp_path: Path, model_idle: Callable[[], bool] | None = None):
    server = make_server(Store(str(tmp_path / "c.db")), 0, notebook=Notebook(ChatDirs.at(tmp_path / "nb")), model_idle=model_idle)
    threading.Thread(target=server.serve_forever, daemon=True).start()
    return server


def ask(server, path: str, body: dict | None = None) -> tuple[int, dict]:
    url = f"http://127.0.0.1:{server.server_port}{path}"
    request = urllib.request.Request(url, data=None if body is None else json.dumps(body).encode(), headers={"content-type": "application/json", "x-margin-ui": "1"})
    try:
        with urllib.request.urlopen(request) as response:
            return response.status, json.load(response)
    except urllib.error.HTTPError as error:
        return error.code, json.load(error)


def test_summarize_says_why_when_the_chat_model_is_busy(tmp_path: Path) -> None:
    server = serve(tmp_path, model_idle=lambda: False)
    try:
        status, answer = ask(server, "/api/notebook/summarize", {"conv": "c-1"})
        assert status == 200
        assert answer["skipped"] == "the chat model is busy or not reachable"
    finally:
        server.shutdown()


def test_summarize_says_so_when_no_summary_model_is_set_up(tmp_path: Path) -> None:
    server = serve(tmp_path, model_idle=lambda: True)
    try:
        status, answer = ask(server, "/api/notebook/summarize", {"conv": "c-1"})
        assert status == 200
        assert answer["skipped"] == "no summary model is set up"
    finally:
        server.shutdown()


def test_an_unknown_what_is_a_400_with_the_choices(tmp_path: Path) -> None:
    server = serve(tmp_path)
    try:
        status, answer = ask(server, "/api/notebook?conv=c-1&what=nope")
        assert status == 400
        assert answer == {"error": "what is index, page, search or resume"}
    finally:
        server.shutdown()
