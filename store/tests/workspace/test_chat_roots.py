"""GET /api/artifacts/roots, /rootdir and /rootfile (chat_roots.py): the folders a chat works in, listed and opened for the Files panel. Real routes over
throwaway folders, with the hostile cases the plan lists (C-497): the token, the read channel, keys, links, pipes, hidden and secret names, caps, races."""

import os
import socket
import tempfile
import urllib.parse
import urllib.request
from pathlib import Path

import pytest
from test_workspace_routes import A, App, B

from chatstore import chat_roots, dir_walk

PNG = b"\x89PNG\r\n\x1a\n" + b"\x00" * 40
PDF = b"%PDF-1.4\n%\xe2\xe3\xcf\xd3\n" + b"\x00" * 40


@pytest.fixture
def app(tmp_path: Path):
    made = App(tmp_path)
    made.chat(A, "One")
    made.chat(B, "Two")
    yield made
    made.server.shutdown()


def tok(app: App) -> dict:
    return {"x-margin-ui": app.token}


def raw(app: App, path: str, headers: dict | None = None):
    try:
        with urllib.request.urlopen(urllib.request.Request(app.base + path, headers=headers if headers is not None else tok(app))) as r:
            return r.status, r.read(), r.headers
    except urllib.error.HTTPError as error:
        return error.code, error.read(), error.headers


def q(**kw: str) -> str:
    return urllib.parse.urlencode(kw)


def roots(app: App, conv: str = A) -> dict:
    status, body = app.get(f"/api/artifacts/roots?chat={conv}", tok(app))
    assert status == 200
    return body


def key_of(app: App, label: str, conv: str = A) -> str:
    return next(r["key"] for r in roots(app, conv)["roots"] if r["label"] == label)


def ls(app: App, key: str, path: str = "", conv: str = A, hidden: int = 0):
    return app.get("/api/artifacts/rootdir?" + q(chat=conv, root=key, path=path, hidden=str(hidden)), tok(app))


def names(body: dict) -> list[str]:
    return [e["name"] for e in body["entries"]]


def project(app: App, *folders: Path, conv: str = A, access: str = "always") -> str:
    ws = app.post("/api/workspaces/create", {"name": "Proj"})[1]["id"]
    for folder in folders:
        assert app.post("/api/workspaces/attach", {"id": ws, "path": str(folder), "access": access})[0] == 200
    assert app.post("/api/workspaces/move", {"conv": conv, "to": ws})[0] == 200
    return ws


@pytest.fixture
def folder(app: App) -> Path:
    path = app.home / "School"
    (path / "notes").mkdir(parents=True)
    (path / "notes" / "a.md").write_text("# hi")
    (path / "b.py").write_text("print(1)")
    project(app, path)
    return path


def test_every_folder_of_the_chat_is_a_root_with_a_label_and_a_key(app: App):
    one, two, outside = app.home / "One", app.home / "Two", app.home.parent / "Elsewhere"
    for path in (one, two, outside):
        path.mkdir()
    project(app, one, two)
    app.store.put("conversations", [{"id": A, "name": "One", "lastModified": 1_700_000_001_000, "cwd": str(outside)}])
    body = roots(app)
    assert [r["label"] for r in body["roots"]] == ["Made in this chat", "One", "Two", "Elsewhere"]
    assert body["roots"][0]["key"] == "chat" and body["roots"][0]["path"] == ""
    keys = [r["key"] for r in body["roots"][1:]]
    assert all(len(k) == 16 for k in keys) and len(set(keys)) == 3
    assert [r["attached"] for r in body["roots"][1:]] == [True, True, False]
    assert [r["isCwd"] for r in body["roots"]] == [False, False, False, True]
    assert body["roots"][1]["path"] == "~/One" and body["roots"][1]["access"] == "always"
    assert body["leftOut"] == {"count": 0, "reasons": []}
    for r in body["roots"][1:]:
        assert ls(app, r["key"])[0] == 200


def test_folders_the_model_is_not_told_about_are_counted_not_silent(app: App):
    ok = app.home / "Ok"
    ok.mkdir()
    ws = project(app, ok)
    app.store.put("conversations", [{"id": A, "name": "One", "lastModified": 1_700_000_001_000, "cwd": str(app.home)}])
    body = roots(app)
    assert [r["label"] for r in body["roots"]] == ["Made in this chat", "Ok"]
    assert body["leftOut"] == {"count": 1, "reasons": ["your home folder"]}
    app.store.put("conversations", [{"id": A, "name": "One", "lastModified": 1_700_000_002_000, "cwd": "/"}])
    assert roots(app)["leftOut"] == {"count": 1, "reasons": ["the whole disk"]}
    # a cwd inside the data folder never reaches the record at all (the store drops it), so there is nothing more to count
    assert ws


def test_a_folder_that_is_gone_is_a_row_with_no_way_in(app: App, folder: Path):
    import shutil

    shutil.rmtree(folder)
    row = next(r for r in roots(app)["roots"] if r["label"] == "School")
    assert row["key"] == "" and row["status"] == "missing"
    assert ls(app, "")[0] == 404


def test_a_folder_lists_one_level_folders_first_and_rows_carry_a_root_tab_id(app: App, folder: Path):
    key = key_of(app, "School")
    status, body = ls(app, key)
    assert status == 200 and names(body) == ["notes", "b.py"]
    assert body["entries"][1]["open"] == f"@root/{A}/{key}/b.py" and body["entries"][1]["type"]
    inner = ls(app, key, "notes")[1]
    assert names(inner) == ["a.md"] and inner["entries"][0]["rel"] == "notes/a.md"
    assert str(folder) not in str(body)


def test_no_token_and_the_read_channel_are_refused_on_all_three(app: App, folder: Path):
    key = key_of(app, "School")
    urls = [f"/api/artifacts/roots?chat={A}", "/api/artifacts/rootdir?" + q(chat=A, root=key), "/api/artifacts/rootfile?" + q(chat=A, root=key, path="b.py")]
    for url in urls:
        assert raw(app, url, {})[0] == 403
        assert raw(app, url, {"x-margin-ui": "wrong"})[0] == 403
        assert raw(app, url, {"x-margin-ui": app.token, "x-margin-access": "read"})[0] == 403
        assert raw(app, url)[0] == 200


def test_another_chats_key_a_made_up_key_and_the_own_key_are_404(app: App, folder: Path):
    key = key_of(app, "School")
    assert ls(app, key, conv=B)[0] == 404
    assert ls(app, "0" * 16)[0] == 404
    assert ls(app, "chat")[0] == 404
    assert ls(app, "")[0] == 404
    assert ls(app, key.upper())[0] == 404
    assert raw(app, "/api/artifacts/rootfile?" + q(chat=B, root=key, path="b.py"))[0] == 404


def test_a_key_stops_working_after_detach_and_after_cwd_changes(app: App, folder: Path):
    key = key_of(app, "School")
    ws = app.dirs.workspace_of(A)
    assert app.post("/api/workspaces/detach", {"id": ws, "path": str(folder)})[0] == 200
    assert ls(app, key)[0] == 404 and raw(app, "/api/artifacts/rootfile?" + q(chat=A, root=key, path="b.py"))[0] == 404
    app.store.put("conversations", [{"id": A, "name": "One", "lastModified": 1_700_000_001_000, "cwd": str(folder)}])
    key2 = key_of(app, "School")
    assert ls(app, key2)[0] == 200
    app.store.put("conversations", [{"id": A, "name": "One", "lastModified": 1_700_000_002_000, "cwd": str(app.home)}])
    assert ls(app, key2)[0] == 404


def test_home_the_disk_and_the_data_folder_are_never_reachable(app: App):
    app.store.put("conversations", [{"id": A, "name": "One", "lastModified": 1_700_000_001_000, "cwd": str(app.home)}])
    assert [r["label"] for r in roots(app)["roots"]] == ["Made in this chat"]
    for path in (app.home, Path("/"), app.data, app.home.parent):
        assert chat_roots.key_of(A, path) not in [r["key"] for r in roots(app)["roots"]]
        assert ls(app, chat_roots.key_of(A, path))[0] == 404


@pytest.mark.parametrize("bad", ["..", "a/..", "/etc", "a\x00b", "a//b", "x\ny"])
def test_a_bad_path_is_a_400(app: App, folder: Path, bad: str):
    key = key_of(app, "School")
    assert ls(app, key, bad)[0] == 400
    assert raw(app, "/api/artifacts/rootfile?" + q(chat=A, root=key, path=bad))[0] == 400
    status, _, _ = raw(app, f"/api/artifacts/rootdir?chat={A}&root={key}&path=%2e%2e")
    assert status == 400


def test_links_on_the_way_and_at_the_end_are_refused_or_skipped(app: App, folder: Path, tmp_path: Path):
    outside = tmp_path / "outside"
    outside.mkdir()
    (outside / "leak.txt").write_text("LEAK")
    (folder / "dirlink").symlink_to(outside)
    (folder / "filelink").symlink_to(outside / "leak.txt")
    key = key_of(app, "School")
    body = ls(app, key)[1]
    rows = {e["name"]: e for e in body["entries"]}
    assert rows["dirlink"]["kind"] == "link" and rows["filelink"]["kind"] == "link" and rows["dirlink"]["label"] == str(outside)  # listed, with where it points; never followed
    assert ls(app, key, "dirlink")[0] == 404
    assert raw(app, "/api/artifacts/rootfile?" + q(chat=A, root=key, path="dirlink/leak.txt"))[0] == 404
    assert raw(app, "/api/artifacts/rootfile?" + q(chat=A, root=key, path="filelink"))[0] == 404


def test_a_root_that_is_a_link_is_served_as_its_target_and_only_under_the_target_key(app: App, tmp_path: Path):
    real = tmp_path / "real"
    real.mkdir()
    (real / "x.txt").write_text("x")
    folder = app.home / "Linked"
    folder.symlink_to(real)
    project(app, folder)
    # the person attached it, so its target is the folder; the key names the target, never the link
    status, body = ls(app, chat_roots.key_of(A, os.path.realpath(folder)))
    assert status == 200 and "x.txt" in names(body)
    assert ls(app, chat_roots.key_of(A, str(folder)))[0] == 404
    # and the open of a link as the root itself still fails
    with pytest.raises(OSError):
        dir_walk.open_folder(str(folder), [])


def test_a_folder_swapped_for_a_link_between_list_and_open_is_404(app: App, folder: Path, tmp_path: Path):
    import shutil

    key = key_of(app, "School")
    assert ls(app, key, "notes")[0] == 200
    outside = tmp_path / "outside"
    outside.mkdir()
    (outside / "a.md").write_text("LEAK")
    shutil.rmtree(folder / "notes")
    (folder / "notes").symlink_to(outside)
    assert ls(app, key, "notes")[0] == 404
    status, body, _ = raw(app, "/api/artifacts/rootfile?" + q(chat=A, root=key, path="notes/a.md"))
    assert status == 404 and b"LEAK" not in body


def test_pipes_sockets_and_hard_links_are_skipped_and_nothing_hangs(app: App, folder: Path, tmp_path: Path):
    os.mkfifo(folder / "pipe")
    short = Path(tempfile.mkdtemp(dir="/tmp"))
    sock = socket.socket(socket.AF_UNIX)
    sock.bind(str(short / "s"))
    os.rename(short / "s", folder / "sock")
    os.link(folder / "b.py", folder / "twin.py")
    try:
        key = key_of(app, "School")
        rows = {e["name"]: e["kind"] for e in ls(app, key)[1]["entries"]}
        assert rows == {"notes": "dir", "b.py": "file", "pipe": "other", "sock": "other", "twin.py": "file"}  # everything is a row, nothing is opened
        assert raw(app, "/api/artifacts/rootfile?" + q(chat=A, root=key, path="pipe"))[0] == 404
        assert raw(app, "/api/artifacts/rootfile?" + q(chat=A, root=key, path="sock"))[0] == 404
        assert raw(app, "/api/artifacts/rootfile?" + q(chat=A, root=key, path="twin.py"))[0] == 404
    finally:
        sock.close()


def test_it_is_a_file_explorer_everything_is_listed_and_opened(app: App, folder: Path):
    (folder / ".git").mkdir()
    (folder / ".git" / "config").write_text("cfg")
    for name in (".env", ".env.local", "id_rsa", "server.pem", "my_secret.txt", "credentials.json", "tls.key", ".npmrc", "vault.kdbx"):
        (folder / name).write_text("S")
    for name in ("node_modules", "build", "__pycache__", "dist", "target"):
        (folder / name).mkdir()
    key = key_of(app, "School")
    listed = set(names(ls(app, key)[1]))
    assert listed >= {".git", ".env", ".env.local", "id_rsa", "server.pem", "my_secret.txt", "credentials.json", "tls.key", ".npmrc", "vault.kdbx", "node_modules", "build", "__pycache__", "dist", "target", "notes", "b.py"}
    assert set(names(ls(app, key, ".git")[1])) == {"config"}
    for name in (".env", "id_rsa", "credentials.json", ".git/config"):
        status, _body, _ = raw(app, "/api/artifacts/rootfile?" + q(chat=A, root=key, path=name))
        assert status == 200, name


def test_twelve_thousand_entries_are_capped_with_an_honest_count(app: App, folder: Path):
    big = folder / "big"
    big.mkdir()
    for i in range(12_000):
        (big / f"f{i}.txt").touch()
    key = key_of(app, "School")
    status, body = ls(app, key, "big")
    assert status == 200 and len(body["entries"]) == 500 and body["moreAtLeast"] is True and body["more"] == 9_500


def test_every_file_type_opens_with_the_same_answer_as_a_chats_own_file(app: App, folder: Path):
    files = {"p.png": PNG, "d.pdf": PDF, "n.md": b"# T", "c.py": b"print(2)", "blob.zzz": b"\x00\x01\x02\xff", "t.csv": b"a,b\n1,2", "j.json": b'{"a":1}'}
    for name, data in files.items():
        (folder / name).write_bytes(data)
        (app.dirs.chat(A) / "work" / name).write_bytes(data)
    key = key_of(app, "School")
    for name, data in files.items():
        status, body, head = raw(app, "/api/artifacts/rootfile?" + q(chat=A, root=key, path=name))
        own_status, own_body, own_head = raw(app, "/api/artifacts/file?" + q(path=f"@chat/{A}/work/{name}"), {})
        assert (status, body) == (200, data) == (own_status, own_body)
        for h in ("content-type", "content-length", "x-content-type-options", "content-security-policy", "cache-control"):
            assert head[h] == own_head[h], (name, h)


def test_an_oversized_file_and_a_folder_given_for_a_file_are_refused(app: App, folder: Path):
    with open(folder / "huge.bin", "wb") as f:
        f.truncate(10 * 1024 * 1024 + 1)
    key = key_of(app, "School")
    assert raw(app, "/api/artifacts/rootfile?" + q(chat=A, root=key, path="huge.bin"))[0] == 404
    assert raw(app, "/api/artifacts/rootfile?" + q(chat=A, root=key, path="notes"))[0] == 404
    assert raw(app, "/api/artifacts/rootfile?" + q(chat=A, root=key))[0] == 400
    assert raw(app, "/api/artifacts/rootfile?" + q(chat=A, root=key, path="nope.txt"))[0] == 404
    assert ls(app, key, "b.py")[0] == 404


def test_asking_first_folders_give_the_model_no_new_access(app: App):
    ask = app.home / "Asky"
    ask.mkdir()
    (ask / "f.txt").write_text("x")
    project(app, ask, access="ask")
    key = key_of(app, "Asky")
    assert ls(app, key)[0] == 200
    assert next(r for r in roots(app)["roots"] if r["label"] == "Asky")["access"] == "ask"
    # the model's channel never reaches it, and the grant on disk is unchanged
    assert raw(app, "/api/artifacts/rootdir?" + q(chat=A, root=key), {"x-margin-access": "read"})[0] == 403
    assert app.get(f"/api/workspaces/one?id={app.dirs.workspace_of(A)}")[1]["folders"][0]["access"] == "ask"


def test_listing_writes_nothing_into_the_chat_or_the_data_folder(app: App, folder: Path):
    before = sorted(str(p) for p in app.data.rglob("*"))
    key = key_of(app, "School")
    ls(app, key)
    raw(app, "/api/artifacts/rootfile?" + q(chat=A, root=key, path="b.py"))
    assert sorted(str(p) for p in app.data.rglob("*")) == before


def test_a_chat_with_no_folders_has_only_its_own_root(app: App):
    assert roots(app, B)["roots"][0]["key"] == "chat" and len(roots(app, B)["roots"]) == 1
    assert app.get("/api/artifacts/roots?chat=x%2Fy", tok(app))[0] == 400


def test_a_versions_folder_inside_an_attached_folder_opens(app: App, folder: Path):
    (folder / ".versions").mkdir()
    (folder / ".versions" / "old.txt").write_text("OLD")
    key = key_of(app, "School")
    assert ".versions" in names(ls(app, key)[1])
    assert names(ls(app, key, ".versions")[1]) == ["old.txt"]
    status, body, _ = raw(app, "/api/artifacts/rootfile?" + q(chat=A, root=key, path=".versions/old.txt"))
    assert status == 200 and body == b"OLD"


def test_the_chats_own_folder_keeps_the_strict_listing(app: App):
    folder = app.dirs.chat(A) / "work"
    os.mkfifo(folder / "pipe")
    (folder / "link").symlink_to(folder / "f.txt")
    status, body = app.get("/api/artifacts/dir?" + q(chat=A), tok(app))
    assert status == 200 and "pipe" not in str(body) and "link" not in [e["name"] for e in body["entries"]]
