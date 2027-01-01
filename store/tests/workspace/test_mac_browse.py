"""GET /api/files/mac/places, /dir, /file and /resolve (mac_browse.py, C-505): browse this Mac. Real routes over throwaway folders and a temp HOME."""

import os
import signal
import threading
import urllib.parse
import urllib.request
from pathlib import Path

import pytest
from test_workspace_routes import A, App

from chatstore import dir_walk, mac_browse

pytestmark = pytest.mark.skipif(not hasattr(os, "mkfifo"), reason="needs a Unix disk")


@pytest.fixture
def app(tmp_path: Path):
    made = App(tmp_path)
    made.chat(A, "One")
    yield made
    made.server.shutdown()


def tok(app: App) -> dict:
    return {"x-margin-ui": app.token}


def raw(app: App, path: str, headers: dict | None = None):
    try:
        with urllib.request.urlopen(urllib.request.Request(app.base + path, headers=headers if headers is not None else tok(app)), timeout=10) as r:
            return r.status, r.read(), r.headers
    except urllib.error.HTTPError as error:
        return error.code, error.read(), error.headers


def q(**kw: str) -> str:
    return urllib.parse.urlencode(kw)


def ls(app: App, path: str = "", root: str = "mac-home"):
    return app.get("/api/files/mac/dir?" + q(root=root, path=path), tok(app))


def resolve(app: App, path: str, root: str = "mac-home"):
    return app.get("/api/files/mac/resolve?" + q(root=root, path=path), tok(app))


def kinds(body: dict) -> dict[str, str]:
    return {e["name"]: e["kind"] for e in body["entries"]}


def test_every_route_needs_the_page_token_and_refuses_the_read_channel(app: App):
    (app.home / "a.txt").write_text("A")
    urls = ["/api/files/mac/places", "/api/files/mac/dir?" + q(root="mac-home"), "/api/files/mac/file?" + q(root="mac-home", path="a.txt"),
            "/api/files/mac/resolve?" + q(root="mac-home", path="a.txt")]
    for url in urls:
        assert raw(app, url, {})[0] == 403
        assert raw(app, url, {"x-margin-ui": "wrong"})[0] == 403
        assert raw(app, url, {"x-margin-ui": app.token, "x-margin-access": "read"})[0] == 403
    assert [raw(app, u)[0] for u in urls[:3]] == [200, 200, 200]


def test_a_bad_root_or_path_is_400(app: App):
    assert ls(app, "", "nope")[0] == 400
    assert ls(app, "", "")[0] == 400
    for bad in ("..", "a/../b", "a//b", "/etc", "a\x01b", "a/."):
        assert ls(app, bad)[0] == 400, bad
        assert raw(app, "/api/files/mac/file?" + q(root="mac-home", path=bad))[0] == 400, bad
        assert resolve(app, bad)[0] == 400, bad
    assert raw(app, "/api/files/mac/file?" + q(root="mac-home"))[0] == 400
    assert resolve(app, "")[0] == 400


def test_home_lists_everything_including_dotfiles_and_the_data_folder(app: App):
    (app.home / ".zshrc").write_text("x")
    (app.home / "Documents").mkdir()
    status, body = ls(app)
    assert status == 200 and kinds(body) == {".margin": "dir", ".zshrc": "file", "Documents": "dir"}
    assert body["where"] == "~" and body["path"] == "" and body["root"] == "mac-home"
    assert body["entries"][0]["open"] == "@mac/mac-home/.margin" or body["entries"][0]["open"].startswith("@mac/mac-home/")
    assert str(app.home) not in str(body)
    assert ls(app, ".margin")[0] == 200  # the data folder is open: macOS is the gate


def test_same_row_shape_as_an_attached_folder(app: App):
    folder = app.home / "School"
    folder.mkdir()
    (folder / "b.py").write_text("1")
    ws = app.post("/api/workspaces/create", {"name": "P"})[1]["id"]
    assert app.post("/api/workspaces/attach", {"id": ws, "path": str(folder), "access": "always"})[0] == 200
    assert app.post("/api/workspaces/move", {"conv": A, "to": ws})[0] == 200
    key = next(r["key"] for r in app.get(f"/api/artifacts/roots?chat={A}", tok(app))[1]["roots"] if r["label"] == "School")
    _, theirs = app.get("/api/artifacts/rootdir?" + q(chat=A, root=key), tok(app))
    _, mine = ls(app, "School")
    assert set(theirs) - {"chat"} <= set(mine) and {"where", "refusal"} <= set(mine)
    assert set(theirs["entries"][0]) == set(mine["entries"][0]) - {"label"} | ({"label"} & set(theirs["entries"][0]))
    assert [e["name"] for e in mine["entries"]] == ["b.py"] and mine["where"] == "~/School"


def test_folder_rows_come_first_and_nested_paths_work(app: App):
    (app.home / "d" / "e").mkdir(parents=True)
    (app.home / "d" / "e" / "f.md").write_text("# hi")
    (app.home / "a.txt").write_text("a")
    assert [e["name"] for e in ls(app)[1]["entries"]][:2] == [".margin", "d"]
    status, body = ls(app, "d/e")
    assert status == 200 and body["entries"][0]["rel"] == "d/e/f.md" and body["where"] == "~/d/e"
    status, data, headers = raw(app, "/api/files/mac/file?" + q(root="mac-home", path="d/e/f.md"))
    assert status == 200 and data == b"# hi"
    assert headers["x-content-type-options"] == "nosniff" and "sandbox" in headers["content-security-policy"] and headers["cache-control"] == "no-store"


def test_the_whole_disk_root_opens_at_the_top(app: App):
    status, body = ls(app, "", "mac-disk")
    assert status == 200 and body["where"] == "/" and body["refusal"] == "the whole disk"
    assert "Users" in kinds(body) or "etc" in kinds(body) or body["entries"]


def test_home_and_data_folder_say_why_they_cannot_be_attached(app: App):
    assert ls(app)[1]["refusal"] == "your home folder"
    assert ls(app, ".margin")[1]["refusal"] == "Margin's own data folder"
    (app.home / "ok").mkdir()
    assert ls(app, "ok")[1]["refusal"] is None


def test_places_lists_home_disks_and_the_whole_disk(app: App):
    status, body = app.get("/api/files/mac/places", tok(app))
    assert status == 200
    places = body["places"]
    assert places[0]["root"] == "mac-home" and places[0]["label"] == "Home" and places[0]["refusal"] == "your home folder"
    assert places[-1] == {"id": "disk", "label": "Whole disk", "kind": "disk", "root": "mac-disk", "rel": "", "refusal": "the whole disk"}
    for place in places:
        assert ls(app, place["rel"], place["root"])[0] == 200
    assert str(app.home) not in str(body)


def test_a_versions_folder_opens(app: App):
    (app.home / "p" / ".versions").mkdir(parents=True)
    (app.home / "p" / ".versions" / "x.txt").write_text("V")
    assert [e["name"] for e in ls(app, "p/.versions")[1]["entries"]] == ["x.txt"]
    assert raw(app, "/api/files/mac/file?" + q(root="mac-home", path="p/.versions/x.txt"))[1] == b"V"


def test_links_are_listed_and_never_followed_at_the_top_or_the_middle(app: App, tmp_path: Path):
    outside = tmp_path / "outside"
    outside.mkdir()
    (outside / "leak.txt").write_text("LEAK")
    (app.home / "dirlink").symlink_to(outside)
    (app.home / "filelink").symlink_to(outside / "leak.txt")
    body = ls(app)[1]
    rows = {e["name"]: e for e in body["entries"]}
    assert rows["dirlink"]["kind"] == "link" and rows["dirlink"]["label"] == str(outside) and rows["filelink"]["type"] == "link"
    assert ls(app, "dirlink")[0] == 404  # a link as the last piece
    assert raw(app, "/api/files/mac/file?" + q(root="mac-home", path="dirlink/leak.txt"))[0] == 404  # a link in the middle
    status, data, _ = raw(app, "/api/files/mac/file?" + q(root="mac-home", path="filelink"))
    assert status == 404 and b"LEAK" not in data  # a link at the end


def test_resolve_names_the_target_so_the_page_can_walk_there_itself(app: App, tmp_path: Path):
    outside = tmp_path / "outside"
    (outside / "inner").mkdir(parents=True)
    (outside / "leak.txt").write_text("LEAK")
    (app.home / "dirlink").symlink_to(outside)
    (app.home / "filelink").symlink_to(outside / "leak.txt")
    (app.home / "rel").mkdir()
    (app.home / "rel" / "up").symlink_to("../real")
    (app.home / "real").mkdir()
    status, body = resolve(app, "dirlink")
    assert status == 200 and body["kind"] == "dir" and body["root"] == "mac-disk" and "/" + body["rel"] == os.path.realpath(outside)
    assert body["open"] == f"@mac/mac-disk/{body['rel']}"
    assert ls(app, body["rel"], body["root"])[0] == 200  # navigation walks from the start
    assert resolve(app, "filelink")[1]["kind"] == "file"
    status, body = resolve(app, "rel/up")  # a relative link inside the home folder stays in the home root
    assert status == 200 and body == {"root": "mac-home", "rel": "real", "kind": "dir", "open": "@mac/mac-home/real"}
    assert resolve(app, "real")[0] == 404  # not a link
    assert resolve(app, "missing")[0] == 404


def test_a_dangling_link_does_not_resolve(app: App, tmp_path: Path):
    (app.home / "gone").symlink_to(tmp_path / "nowhere")
    assert resolve(app, "gone")[0] == 404
    assert ls(app)[1]["entries"][-1]["kind"] == "link"
    (app.home / "loop").symlink_to(app.home / "loop")
    assert resolve(app, "loop")[0] == 404


def test_a_fifo_is_listed_as_other_and_never_opened_or_hung_on(app: App):
    os.mkfifo(app.home / "pipe")
    timer = threading.Timer(15, lambda: os.kill(os.getpid(), signal.SIGABRT))  # a hang kills the test run instead of blocking it
    timer.start()
    try:
        body = ls(app)[1]
        assert kinds(body)["pipe"] == "other"
        assert raw(app, "/api/files/mac/file?" + q(root="mac-home", path="pipe"))[0] == 404
        assert resolve(app, "pipe")[0] == 404
    finally:
        timer.cancel()


def test_a_hard_linked_file_is_listed_and_readable_here(app: App):
    (app.home / "one.txt").write_text("SAME")
    os.link(app.home / "one.txt", app.home / "two.txt")
    assert kinds(ls(app)[1])["two.txt"] == "file"
    assert raw(app, "/api/files/mac/file?" + q(root="mac-home", path="two.txt"))[1] == b"SAME"


def test_an_icloud_placeholder_is_labelled(app: App):
    (app.home / ".Report.pdf.icloud").write_text("")
    row = next(e for e in ls(app)[1]["entries"] if e["name"] == ".Report.pdf.icloud")
    assert "iCloud" in row["label"]


@pytest.mark.skipif(os.geteuid() == 0, reason="root ignores file modes")
def test_a_folder_or_file_the_disk_refuses_is_403_with_the_privacy_note(app: App):
    locked = app.home / "locked"
    locked.mkdir()
    (locked / "x.txt").write_text("x")
    (app.home / "secret.txt").write_text("s")
    os.chmod(locked, 0)
    os.chmod(app.home / "secret.txt", 0)
    try:
        status, body = ls(app, "locked")
        assert status == 403 and body["tcc"] is True and "Privacy" in body["error"]
        status, data, _ = raw(app, "/api/files/mac/file?" + q(root="mac-home", path="locked/x.txt"))
        assert status == 403 and b'"tcc": true' in data
        assert raw(app, "/api/files/mac/file?" + q(root="mac-home", path="secret.txt"))[0] == 403
    finally:
        os.chmod(locked, 0o700)
        os.chmod(app.home / "secret.txt", 0o600)


def test_a_file_over_10mb_is_refused_and_a_missing_one_is_404(app: App):
    with open(app.home / "big.bin", "wb") as handle:
        handle.truncate(11 * 1024 * 1024)
    assert raw(app, "/api/files/mac/file?" + q(root="mac-home", path="big.bin"))[0] == 404
    assert raw(app, "/api/files/mac/file?" + q(root="mac-home", path="nope.txt"))[0] == 404
    assert raw(app, "/api/files/mac/file?" + q(root="mac-home", path="."))[0] == 400


def test_nothing_is_written_by_browsing(app: App):
    before = sorted(p.name for p in app.home.rglob("*"))
    ls(app)
    app.get("/api/files/mac/places", tok(app))
    assert sorted(p.name for p in app.home.rglob("*")) == before


def test_mac_rel_accepts_a_history_piece_but_nothing_else_unsafe():
    assert dir_walk.mac_rel("a/.versions/b") == ["a", ".versions", "b"]
    for bad in ("", "..", "a/..", "/a", "a\x00b", "a//b"):
        with pytest.raises(mac_browse.ArtifactError):
            dir_walk.mac_rel(bad)
