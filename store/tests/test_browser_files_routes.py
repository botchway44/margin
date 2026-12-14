"""POST /api/chats/<id>/browser-downloads, /api/chats/<id>/browser-downloads/text and /api/browser-downloads (C-359): the desktop app asks the store to move a
staged download into place. Page token required; a bad chat id, a bad body or a bad staged name is refused and nothing is written. Also the Files tab rows
(workspace_files.py) and the browser log line (no query string, no address)."""

import json
import threading
import urllib.error
import urllib.request
from pathlib import Path

import pytest

from chatstore import sourcelog
from chatstore.chatdirs import ChatDirs
from chatstore.db import Store
from chatstore.server import make_server
from chatstore.workspace_files import project_files

CONV = "9ad6d2a6-aaaa-bbbb-cccc-0123456789ab"


@pytest.fixture
def env(tmp_path: Path):
    dirs = ChatDirs.at(tmp_path / "margin-data")
    server = make_server(Store(":memory:"), chat_dirs=dirs, tree_background=False, allowed_origins={"http://app.local"})
    threading.Thread(target=server.serve_forever, daemon=True).start()
    yield server, dirs
    server.shutdown()


def token(server) -> str:
    req = urllib.request.Request(f"http://127.0.0.1:{server.server_port}/api/ui-token", headers={"Origin": "http://app.local", "Sec-Fetch-Site": "same-origin"})
    with urllib.request.urlopen(req) as r:
        return json.loads(r.read())["token"]


def post(server, path: str, body: object = None, tok: str | None = "", raw: bytes | None = None, ctype: str = "application/json") -> tuple[int, dict]:
    headers = {"content-type": ctype}
    if tok is not None:
        headers["x-margin-ui"] = token(server) if tok == "" else tok
    data = raw if raw is not None else json.dumps(body).encode()
    req = urllib.request.Request(f"http://127.0.0.1:{server.server_port}{path}", data=data, headers=headers, method="POST")
    try:
        with urllib.request.urlopen(req) as r:
            return r.status, json.loads(r.read())
    except urllib.error.HTTPError as error:
        return error.code, json.load(error)


def stage(dirs: ChatDirs, data: bytes, name: str = "a1b2c3.part") -> str:
    folder = dirs.cache / "downloads-in"
    folder.mkdir(parents=True, exist_ok=True)
    (folder / name).write_bytes(data)
    return name


def test_the_page_token_is_required(env):
    server, dirs = env
    staged = stage(dirs, b"a,b\n")
    body = {"staged": staged, "name": "x.csv", "host": "docs.example.com"}
    assert post(server, f"/api/chats/{CONV}/browser-downloads", body, tok=None)[0] == 403
    assert post(server, f"/api/chats/{CONV}/browser-downloads", body, tok="wrong")[0] == 403
    assert post(server, "/api/browser-downloads", body, tok=None)[0] == 403
    assert (dirs.cache / "downloads-in" / staged).exists()  # nothing was moved


def test_a_download_is_saved_and_answers_what_the_model_is_told(env):
    server, dirs = env
    staged = stage(dirs, b"a,b\n1,2\n")
    status, got = post(server, f"/api/chats/{CONV}/browser-downloads", {"staged": staged, "name": "../../x.csv", "host": "docs.example.com", "contentType": "text/csv"})
    assert status == 200 and got["ok"] is True and got["path"] == "work/downloads/x.csv" and got["type"] == "csv" and got["size"] == 8
    assert (dirs.work(CONV) / "downloads" / "x.csv").read_bytes() == b"a,b\n1,2\n"


def test_a_cap_is_a_200_with_one_sentence(env):
    server, dirs = env
    staged = stage(dirs, b"")
    with (dirs.cache / "downloads-in" / staged).open("r+b") as h:
        h.truncate(101 * 1024 * 1024)
    status, got = post(server, f"/api/chats/{CONV}/browser-downloads", {"staged": staged, "name": "big.bin", "host": "h.example.com"})
    assert status == 200 and got == {"ok": False, "refused": "not saved: over 100 MB"}


def test_no_chat_goes_to_the_app_folder(env):
    server, dirs = env
    staged = stage(dirs, b"a,b\n")
    status, got = post(server, "/api/browser-downloads", {"staged": staged, "name": "x.csv", "host": "docs.example.com"})
    assert status == 200 and got["ok"] is True and (dirs.root / "browser-downloads" / "x.csv").exists()


@pytest.mark.parametrize("path", ["/api/chats/../x/browser-downloads", "/api/chats/a%2Fb/browser-downloads", "/api/chats/" + "x" * 200 + "/browser-downloads"])
def test_a_bad_chat_id_is_refused(env, path):
    server, dirs = env
    staged = stage(dirs, b"x")
    status, _ = post(server, path, {"staged": staged, "name": "x.csv", "host": "h.example.com"})
    assert status in (400, 404)
    assert (dirs.cache / "downloads-in" / staged).exists() and not (dirs.root / "chats").exists()


def test_a_bad_body_a_bad_type_and_a_bad_staged_name_are_refused(env):
    server, dirs = env
    path = f"/api/chats/{CONV}/browser-downloads"
    assert post(server, path, raw=b"not json")[0] == 400
    assert post(server, path, raw=b"[1]")[0] == 400
    assert post(server, path, {"staged": "x", "name": "a"}, ctype="text/plain")[0] == 415
    assert post(server, path, {"staged": "../etc/passwd", "name": "a", "host": "h.example.com"})[0] == 400
    assert post(server, path, {"staged": "nothing.part", "name": "a", "host": "h.example.com"})[0] == 400
    assert post(server, path, raw=b"{" + b" " * 30_000 + b"}")[0] == 413


def test_the_log_line_has_the_host_and_name_but_no_address(env, tmp_path):
    server, dirs = env
    sourcelog.configure(tmp_path / "logs")
    try:
        staged = stage(dirs, b"a,b\n")
        post(server, f"/api/chats/{CONV}/browser-downloads", {"staged": staged, "name": "x.csv", "host": "https://docs.example.com/p?token=abc123"})
        post(server, f"/api/chats/{CONV}/browser-downloads", {"staged": stage(dirs, b"a,b\n", "b.part"), "name": "y.csv", "host": "docs.example.com"})
    finally:
        sourcelog.configure(None)
    text = (tmp_path / "logs" / "browser.log").read_text()
    assert "download" in text and "host=docs.example.com" in text and "name=y.csv" in text and "bytes=4" in text and "type=csv" in text and "outcome=saved" in text
    assert "?" not in text and "token" not in text and "http" not in text


def test_a_pdf_text_copy_is_stored_next_to_the_pdf(env):
    server, dirs = env
    staged = stage(dirs, b"%PDF-1.7\n%\xe2\xe3\n")
    post(server, f"/api/chats/{CONV}/browser-downloads", {"staged": staged, "name": "paper.pdf", "host": "docs.example.com"})
    status, got = post(server, f"/api/chats/{CONV}/browser-downloads/text", {"name": "paper.pdf", "text": "page one words"})
    assert status == 200 and got["path"] == "work/downloads/paper.pdf.txt"
    assert (dirs.work(CONV) / "downloads" / "paper.pdf.txt").read_text() == "page one words"
    assert post(server, f"/api/chats/{CONV}/browser-downloads/text", {"name": "paper.pdf", "text": "x"}, tok=None)[0] == 403
    assert post(server, f"/api/chats/{CONV}/browser-downloads/text", {"name": "nothing.pdf", "text": "x"})[0] == 400


def test_a_text_copy_is_only_for_a_pdf_the_store_saved(env):
    server, dirs = env
    post(server, f"/api/chats/{CONV}/browser-downloads", {"staged": stage(dirs, b"a,b\n"), "name": "x.csv", "host": "docs.example.com"})
    assert post(server, f"/api/chats/{CONV}/browser-downloads/text", {"name": "x.csv", "text": "x"})[0] == 400
    work = dirs.work(CONV)
    (work / "mine.pdf").write_bytes(b"%PDF-1.7\n")  # a file the model made: not a download
    assert post(server, f"/api/chats/{CONV}/browser-downloads/text", {"name": "mine.pdf", "text": "x"})[0] == 400


def test_the_files_tab_row_says_where_it_came_from_and_that_it_was_not_opened(env):
    server, dirs = env
    post(server, f"/api/chats/{CONV}/browser-downloads", {"staged": stage(dirs, b"a,b\n"), "name": "x.csv", "host": "docs.example.com"})
    post(server, f"/api/chats/{CONV}/browser-downloads", {"staged": stage(dirs, b"\x7fELF" + b"\x00" * 40, "e.part"), "name": "tool", "host": "files.example.com"})
    (dirs.work(CONV) / "plain.txt").write_text("made by the model")
    rows = project_files(Store(":memory:"), dirs, [{"id": CONV, "name": "Chat"}], 50)["files"]
    by_name = {str(r["name"]).split("/")[-1]: r for r in rows}
    assert by_name["x.csv"]["host"] == "docs.example.com" and by_name["x.csv"]["notOpened"] is False
    assert by_name["tool"]["host"] == "files.example.com" and by_name["tool"]["notOpened"] is True
    assert "host" not in by_name["plain.txt"] and ".sources.jsonl" not in by_name


def test_the_app_folder_and_the_staging_folder_are_outside_what_a_chats_tools_reach(env):
    _server, dirs = env
    reach = [str(p) for p in dirs.allowed_for(CONV)]
    for private in (dirs.root / "browser-downloads", dirs.cache / "downloads-in"):
        assert not any(str(private) == a or str(private).startswith(a.rstrip("/") + "/") for a in reach), private


def test_the_page_can_ask_where_a_chats_downloads_came_from(env):
    server, dirs = env
    post(server, f"/api/chats/{CONV}/browser-downloads", {"staged": stage(dirs, b"a,b\n"), "name": "x.csv", "host": "docs.example.com"})
    with urllib.request.urlopen(f"http://127.0.0.1:{server.server_port}/api/chats/{CONV}/browser-downloads") as r:
        got = json.loads(r.read())
    assert got == {"files": {"x.csv": {"host": "docs.example.com", "type": "csv", "notOpened": False}}, "count": 1}
    with pytest.raises(urllib.error.HTTPError) as bad:
        urllib.request.urlopen(f"http://127.0.0.1:{server.server_port}/api/chats/{'x' * 200}/browser-downloads")
    assert bad.value.code == 400


def test_the_listing_counts_downloads_even_when_their_sources_are_gone(env):
    server, dirs = env
    post(server, f"/api/chats/{CONV}/browser-downloads", {"staged": stage(dirs, b"a,b\n"), "name": "x.csv", "host": "docs.example.com"})
    (dirs.work(CONV) / "downloads" / ".sources.jsonl").unlink()
    with urllib.request.urlopen(f"http://127.0.0.1:{server.server_port}/api/chats/{CONV}/browser-downloads") as r:
        got = json.loads(r.read())
    assert got == {"files": {}, "count": 1}  # the page still fences: there ARE downloads
