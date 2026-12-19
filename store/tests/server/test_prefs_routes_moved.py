"""C-63: the prefs routes moved from server.py to prefs_routes.py. These pin each answer and message."""

from __future__ import annotations

import http.client
import json
import threading
from pathlib import Path

import pytest

from chatstore import prefs_routes
from chatstore.folderguard import GRANTS_KEY
from chatstore.prefs import Prefs
from chatstore.server import make_server
from chatstore.db import Store


@pytest.fixture()
def prefs(tmp_path: Path) -> Prefs:
    return Prefs(tmp_path / "prefs.json")


def send(prefs: Prefs | None, body: object, importing: bool = False) -> tuple[int, dict]:
    return prefs_routes.change(prefs, lambda: json.dumps(body).encode(), importing)


def test_no_prefs_file_is_a_404_with_its_own_words() -> None:
    assert send(None, {"key": "a", "value": 1}) == (404, {"error": "settings are not kept here"})


def test_a_body_that_is_not_an_object_is_a_400(prefs: Prefs) -> None:
    assert send(prefs, []) == (400, {"error": "send an object"})
    assert send(prefs, [], importing=True) == (400, {"error": "send an object"})


def test_text_that_is_not_json_is_a_400(prefs: Prefs) -> None:
    status, answer = prefs_routes.change(prefs, lambda: b"{nope", False)
    assert status == 400 and answer["error"]


def test_the_folder_grants_cannot_be_set_from_here(prefs: Prefs) -> None:
    assert send(prefs, {"key": GRANTS_KEY, "value": []}) == (400, {"error": "that setting is changed from the permission card only"})
    assert GRANTS_KEY not in prefs.all()


def test_a_setting_is_saved_and_the_answer_is_ok(prefs: Prefs) -> None:
    assert send(prefs, {"key": "theme", "value": "dark"}) == (200, {"ok": True})
    assert prefs.all()["theme"] == "dark"


def test_an_import_reports_how_many_came_in(prefs: Prefs) -> None:
    status, answer = send(prefs, {"items": {"theme": "dark", "size": "big"}}, importing=True)
    assert status == 200 and answer == {"imported": 2}
    assert prefs.all()["size"] == "big"


def bad_length(prefs: Prefs | None, path: str, tmp_path: Path) -> tuple[int, dict]:
    """POST with a Content-Length that is not a number (http.client sends the header as given), to a real store."""
    server = make_server(Store(str(tmp_path / "c.db")), 0, {"http://localhost:5173"}, prefs=prefs)
    threading.Thread(target=server.serve_forever, daemon=True).start()
    try:
        connection = http.client.HTTPConnection("127.0.0.1", server.server_port, timeout=10)
        connection.putrequest("POST", path)
        connection.putheader("content-type", "application/json")
        connection.putheader("content-length", "abc")
        connection.endheaders()
        reply = connection.getresponse()
        return reply.status, json.loads(reply.read())
    finally:
        server.shutdown()


@pytest.mark.parametrize("path", ["/api/prefs", "/api/prefs/import"])
def test_a_bad_content_length_is_the_400_main_gives(prefs: Prefs, tmp_path: Path, path: str) -> None:
    assert bad_length(prefs, path, tmp_path) == (400, {"error": "invalid literal for int() with base 10: 'abc'"})


@pytest.mark.parametrize("path", ["/api/prefs", "/api/prefs/import"])
def test_with_no_prefs_file_a_bad_content_length_is_still_the_404(tmp_path: Path, path: str) -> None:
    assert bad_length(None, path, tmp_path) == (404, {"error": "settings are not kept here"})
