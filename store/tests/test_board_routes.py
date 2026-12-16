"""GET/PUT /api/chats/<id>/board and PUT .../board/export/<kind> (chat-whiteboard slice 1): the whiteboard file in a chat's folder.
Page token on the writes, the chat id fenced, 5 MB cap, atomic write, a damaged or oversized file set aside as board.excalidraw.bad and never loaded."""

import json
import threading
import urllib.error
import urllib.request
from pathlib import Path

import pytest

from chatstore.board import BOARD_MAX_BYTES, BadBoard, Boards
from chatstore.chatdirs import ChatDirs
from chatstore.db import Store
from chatstore.server import make_server

CONV = "9ad6d2a6-aaaa-bbbb-cccc-0123456789ab"
OTHER = "1bd6d2a6-aaaa-bbbb-cccc-0123456789ab"
SCENE = {"type": "excalidraw", "version": 2, "source": "margin", "elements": [{"id": "a", "type": "rectangle", "x": 1, "y": 2, "width": 3, "height": 4}], "appState": {}, "files": {}}


@pytest.fixture
def env(tmp_path: Path):
    dirs = ChatDirs.at(tmp_path / "margin-data")
    server = make_server(Store(":memory:"), chat_dirs=dirs, tree_background=False, allowed_origins={"http://app.local"})
    threading.Thread(target=server.serve_forever, daemon=True).start()
    yield server, dirs
    server.shutdown()


def url(server, path: str) -> str:
    return f"http://127.0.0.1:{server.server_port}{path}"


def token(server) -> str:
    req = urllib.request.Request(url(server, "/api/ui-token"), headers={"Origin": "http://app.local", "Sec-Fetch-Site": "same-origin"})
    with urllib.request.urlopen(req) as r:
        return json.loads(r.read())["token"]


def call(server, method: str, path: str, data: bytes | None = None, tok: str | None = "", ctype: str = "application/json") -> tuple[int, dict]:
    headers = {"content-type": ctype}
    if tok is not None:
        headers["x-margin-ui"] = token(server) if tok == "" else tok
    req = urllib.request.Request(url(server, path), data=data, headers=headers, method=method)
    try:
        with urllib.request.urlopen(req) as r:
            return r.status, json.loads(r.read())
    except urllib.error.HTTPError as error:
        return error.code, json.load(error)


def put_scene(server, conv: str = CONV, scene: object = SCENE, **kw) -> tuple[int, dict]:
    return call(server, "PUT", f"/api/chats/{conv}/board", json.dumps(scene).encode(), **kw)


def test_a_chat_with_no_board_says_so(env):
    server, _ = env
    assert call(server, "GET", f"/api/chats/{CONV}/board", tok=None) == (200, {"exists": False})


def test_save_then_load_returns_the_same_scene(env):
    server, dirs = env
    status, body = put_scene(server)
    assert status == 200 and body["ok"] is True
    status, body = call(server, "GET", f"/api/chats/{CONV}/board", tok=None)
    assert status == 200 and body["exists"] is True and json.loads(body["text"]) == SCENE
    assert (dirs.chat(CONV) / "board.excalidraw").is_file()


def test_the_page_token_is_required_to_write(env):
    server, dirs = env
    assert put_scene(server, tok=None)[0] == 403
    assert put_scene(server, tok="not-the-token")[0] == 403
    assert not (dirs.chat(CONV) / "board.excalidraw").exists()


def test_two_chats_have_two_boards(env):
    server, _ = env
    put_scene(server, CONV, SCENE)
    other = {**SCENE, "elements": []}
    put_scene(server, OTHER, other)
    assert json.loads(call(server, "GET", f"/api/chats/{CONV}/board", tok=None)[1]["text"]) == SCENE
    assert json.loads(call(server, "GET", f"/api/chats/{OTHER}/board", tok=None)[1]["text"]) == other


@pytest.mark.parametrize("bad", ["..", "a.b", "a%2Fb", "x" * 81, "%2e%2e"])
def test_the_chat_id_is_fenced(env, bad):
    server, dirs = env
    status, _ = put_scene(server, bad)
    assert status in (400, 404)
    status, _ = call(server, "GET", f"/api/chats/{bad}/board", tok=None)
    assert status in (400, 404)
    assert not list(dirs.root.rglob("board.excalidraw"))


def test_a_board_over_the_size_cap_is_refused_and_nothing_is_written(env):
    server, dirs = env
    big = json.dumps({**SCENE, "pad": "x" * (BOARD_MAX_BYTES + 10)}).encode()
    status, body = call(server, "PUT", f"/api/chats/{CONV}/board", big)
    assert status == 413 and "too big" in body["error"]
    assert not (dirs.chat(CONV) / "board.excalidraw").exists()


def test_just_under_the_cap_is_saved(env):
    server, _ = env
    pad = BOARD_MAX_BYTES - len(json.dumps({**SCENE, "pad": ""})) - 100
    assert pad > 0
    status, _ = put_scene(server, scene={**SCENE, "pad": "x" * pad})
    assert status == 200


@pytest.mark.parametrize("body", [b"not json", b"[]", b'{"type": "other", "elements": []}', b'{"type": "excalidraw"}', b'{"type": "excalidraw", "elements": {}}', b"\xff\xfe"])
def test_what_is_not_a_board_is_refused(env, body):
    server, dirs = env
    status, _ = call(server, "PUT", f"/api/chats/{CONV}/board", body)
    assert status == 400
    assert not (dirs.chat(CONV) / "board.excalidraw").exists()


def test_the_wrong_content_type_is_refused(env):
    server, _ = env
    assert call(server, "PUT", f"/api/chats/{CONV}/board", json.dumps(SCENE).encode(), ctype="text/plain")[0] == 415


def test_a_damaged_file_is_set_aside_and_not_loaded(env):
    server, dirs = env
    folder = dirs.chat(CONV)
    folder.mkdir(parents=True)
    (folder / "board.excalidraw").write_text("{broken")
    status, body = call(server, "GET", f"/api/chats/{CONV}/board", tok=None)
    assert (status, body) == (200, {"exists": False, "setAside": True})
    assert not (folder / "board.excalidraw").exists()
    assert (folder / "board.excalidraw.bad").read_text() == "{broken"
    # asking again: no board, nothing set aside this time
    assert call(server, "GET", f"/api/chats/{CONV}/board", tok=None) == (200, {"exists": False})


def _valid_over_the_cap() -> bytes:
    pad = BOARD_MAX_BYTES - len(json.dumps({**SCENE, "pad": ""})) + 10
    data = json.dumps({**SCENE, "pad": "x" * pad}).encode()
    assert len(data) > BOARD_MAX_BYTES
    return data


def test_the_store_itself_refuses_a_valid_board_over_the_cap(env):
    # the server's body limit is the first fence; this is the second (Boards.write), tested without the first
    _, dirs = env
    with pytest.raises(BadBoard) as error:
        Boards(dirs).write(CONV, _valid_over_the_cap())
    assert error.value.status == 413
    assert not (dirs.chat(CONV) / "board.excalidraw").exists()


def test_an_oversized_file_on_disk_is_set_aside_not_read(env):
    server, dirs = env
    folder = dirs.chat(CONV)
    folder.mkdir(parents=True)
    (folder / "board.excalidraw").write_bytes(_valid_over_the_cap())
    assert call(server, "GET", f"/api/chats/{CONV}/board", tok=None) == (200, {"exists": False, "setAside": True})
    assert (folder / "board.excalidraw.bad").stat().st_size > BOARD_MAX_BYTES


def test_a_link_where_the_file_should_be_is_removed_not_followed(env, tmp_path):
    server, dirs = env
    secret = tmp_path / "secret.json"
    secret.write_text(json.dumps(SCENE))
    folder = dirs.chat(CONV)
    folder.mkdir(parents=True)
    (folder / "board.excalidraw").symlink_to(secret)
    assert call(server, "GET", f"/api/chats/{CONV}/board", tok=None) == (200, {"exists": False, "setAside": True})
    assert secret.read_text() == json.dumps(SCENE)
    # a write replaces the name and never writes through a link
    (folder / "board.excalidraw").symlink_to(secret)
    assert put_scene(server)[0] == 200
    assert secret.read_text() == json.dumps(SCENE)
    assert not (folder / "board.excalidraw").is_symlink()


def test_the_write_leaves_no_temp_file(env):
    server, dirs = env
    put_scene(server)
    assert sorted(p.name for p in dirs.chat(CONV).iterdir()) == ["board.excalidraw"]


@pytest.mark.parametrize("kind,name", [("png", "board.png"), ("svg", "board.svg"), ("json", "board.json")])
def test_an_export_is_saved_in_the_chats_files(env, kind, name):
    server, dirs = env
    status, body = call(server, "PUT", f"/api/chats/{CONV}/board/export/{kind}", b"\x89PNG data", ctype="application/octet-stream")
    assert status == 200 and body["name"] == name
    assert (dirs.work(CONV) / name).read_bytes() == b"\x89PNG data"


def test_an_export_needs_the_token_a_known_kind_and_a_body(env):
    server, dirs = env
    assert call(server, "PUT", f"/api/chats/{CONV}/board/export/png", b"x", tok=None, ctype="application/octet-stream")[0] == 403
    assert call(server, "PUT", f"/api/chats/{CONV}/board/export/exe", b"x", ctype="application/octet-stream")[0] == 404
    assert call(server, "PUT", f"/api/chats/{CONV}/board/export/png", b"", ctype="application/octet-stream")[0] == 400
    assert call(server, "PUT", "/api/chats/..%2Fx/board/export/png", b"x", ctype="application/octet-stream")[0] in (400, 404)
    assert not (dirs.work(CONV) / "board.exe").exists()


def test_the_board_file_is_not_a_file_the_model_worked_on(env):
    server, dirs = env
    put_scene(server)
    # work() would take the chat folder itself as the working folder if board.excalidraw counted as a work file
    assert dirs.work(CONV) == dirs.chat(CONV) / "work"
