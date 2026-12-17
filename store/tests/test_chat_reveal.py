"""POST /api/artifacts/reveal (chat_reveal.py): where a chat's file is on disk, for the desktop app's Show in Finder. Only the desktop pairing token is
answered; the fence is the one opening a file runs. Real routes over throwaway folders, with the hostile cases earlier Files reviews found."""

import http.client
import json
import os
import shutil
import threading
import unicodedata
import urllib.error
import urllib.request
from pathlib import Path

import pytest
from test_workspace_routes import UI, A, App

from chatstore.bridge import SignedInBrowser
from chatstore.server import make_server

PAIR = "p" * 24
SECRET = "PRIVATE-RULES-TEXT"


class Revealer(App):
    """The workspace-routes app, with a desktop pairing so the reveal route can be asked the way the desktop app asks."""

    def __init__(self, tmp: Path) -> None:
        super().__init__(tmp)
        self.bridge = SignedInBrowser()
        self.bridge.hello(PAIR)
        self.server.shutdown()
        self.server = make_server(self.store, chat_dirs=self.dirs, notes_dir=self.data / "workspaces", workspace_file=self.data / "workspace.json",
                                  data_root=self.data, home=self.home, tree_background=False, allowed_origins={"http://app.local"}, bridge=self.bridge)
        threading.Thread(target=self.server.serve_forever, daemon=True).start()
        self.base = f"http://127.0.0.1:{self.server.server_port}"
        self.token = self.get("/api/ui-token", UI)[1]["token"]

    def reveal(self, path: str, conv: str = A, page: bool = False, desktop: bool = True, body: dict | None = None):
        headers = {"content-type": "application/json"}
        if page:
            headers["x-margin-ui"] = self.token
        if desktop:
            headers["x-bridge-token"] = PAIR
        data = json.dumps(body if body is not None else {"chat": conv, "path": path}).encode()
        try:
            with urllib.request.urlopen(urllib.request.Request(self.base + "/api/artifacts/reveal", data, headers)) as r:
                return r.status, json.load(r)
        except urllib.error.HTTPError as error:
            return error.code, json.load(error)


@pytest.fixture
def app(tmp_path: Path):
    made = Revealer(tmp_path)
    made.chat(A, "One")
    yield made
    made.server.shutdown()


def put(app: Revealer, rel: str, text: str = "x", conv: str = A) -> Path:
    path = app.dirs.chat(conv) / rel
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(text)
    return path


def test_a_file_and_a_folder_answer_their_real_path_and_kind(app: Revealer):
    put(app, "work/charts/a.png")
    chat = os.path.realpath(app.dirs.chat(A))
    assert app.reveal("work/charts/a.png") == (200, {"path": f"{chat}/work/charts/a.png", "kind": "file", "chatRoot": chat})
    assert app.reveal("work/charts") == (200, {"path": f"{chat}/work/charts", "kind": "dir", "chatRoot": chat})
    assert app.reveal("work")[1]["kind"] == "dir"


def test_the_page_token_alone_is_refused_and_so_is_no_token(app: Revealer):
    put(app, "work/a.txt")
    for page, desktop in ((True, False), (False, False)):
        status, body = app.reveal("work/a.txt", page=page, desktop=desktop)
        assert status == 403 and "path" not in body
    assert app.reveal("work/a.txt", page=True, desktop=True)[0] == 200


def test_a_wrong_pairing_token_is_refused(app: Revealer):
    request = urllib.request.Request(app.base + "/api/artifacts/reveal", json.dumps({"chat": A, "path": "work/f.txt"}).encode(),
                                     {"content-type": "application/json", "x-bridge-token": "q" * 24, "x-margin-ui": app.token})
    with pytest.raises(urllib.error.HTTPError) as refused:
        urllib.request.urlopen(request)
    assert refused.value.code == 403


@pytest.mark.parametrize("body", [{}, {"chat": A}, {"path": "work"}, {"chat": A, "path": ""}, {"chat": 5, "path": "work"}, {"chat": A, "path": ["work"]},
                                  {"chat": A, "path": None}, {"chat": "..", "path": "work"}, {"chat": "x" * 200, "path": "work"}, {"chat": "", "path": "work"}])
def test_a_bad_body_is_a_400(app: Revealer, body: dict):
    assert app.reveal("", body=body)[0] == 400


@pytest.mark.parametrize("path", [
    "work/../rules.md", "./CHAT.md", "../x", "..", "work/..", "a/../b", "/etc", "/etc/passwd", "/", "work/./x", "work//x", "work/", "work/x/",
    "Rules.MD", "rules.md", "CHAT.md", "chat.md", "NoteBook", "NoteBook/x", "Pins.jsonl.tmp", "pins.x", "jobs", "episodes",
    unicodedata.normalize("NFD", "notebook"), ".versions", ".VERSIONS", "work/.versions", "work/.hidden", ".history", "x\x00y", "x\ny",
    "x" * 1100, "/".join(["d"] * 33), "y" * 256, "work\\..\\rules.md", "work/.sources.jsonl", "work/.SOURCES.jsonl", "~", "work/\ud800",
])
def test_hostile_paths_are_refused_never_a_500(app: Revealer, path: str):
    put(app, "rules.md", SECRET)
    for own in ("notebook/x.md", "NoteBook/x.md", "episodes/e.md", "jobs/j.json", "pins.x/f", "work/d/f"):  # private entries that really exist
        put(app, own, SECRET)
    status, body = app.reveal(path)
    assert status in (400, 404) and SECRET not in str(body) and "path" not in body


def test_the_sources_bookkeeping_file_is_refused_even_though_it_exists(app: Revealer):
    put(app, "work/.sources.jsonl", SECRET)
    assert app.reveal("work/.sources.jsonl")[0] == 400


def test_an_absolute_path_is_never_taken_even_when_it_is_inside_the_chat(app: Revealer):
    put(app, "work/a.txt")
    inside = str(app.dirs.chat(A) / "work" / "a.txt")
    assert app.reveal(inside)[0] in (400, 404)


def test_a_missing_file_chat_or_folder_is_a_404_in_plain_words(app: Revealer):
    other = "cccccccc-3333-4333-8333-333333333333"
    for status, body in (app.reveal("work/nope.txt"), app.reveal("work/nope/x"), app.reveal("work", conv=other), app.reveal("/".join(["d"] * 30))):
        assert status == 404 and body == {"error": "That file is not there any more."}


def test_a_link_to_a_file_or_a_folder_is_refused_and_so_is_anything_beyond_it(app: Revealer, tmp_path: Path):
    secret = put(app, "rules.md", SECRET)
    outside = tmp_path / "outside"
    outside.mkdir()
    (outside / "leak.txt").write_text(SECRET)
    work = app.dirs.chat(A) / "work"
    (work / "filelink").symlink_to(secret)
    (work / "dirlink").symlink_to(outside)
    (work / "dangling").symlink_to(tmp_path / "gone")
    (app.dirs.chat(A) / "olddir").symlink_to(outside)
    for path in ("work/filelink", "work/dirlink", "work/dirlink/leak.txt", "work/dirlink/..", "work/dangling", "olddir", "olddir/leak.txt"):
        status, body = app.reveal(path)
        assert status in (400, 404) and SECRET not in str(body) and str(outside) not in str(body)


def test_a_linked_work_folder_and_a_linked_chat_folder_reveal_nothing(app: Revealer, tmp_path: Path):
    outside = tmp_path / "outside"
    outside.mkdir()
    (outside / "leak.txt").write_text(SECRET)
    work = app.dirs.chat(A) / "work"
    shutil.rmtree(work)
    work.symlink_to(outside)
    assert app.reveal("work")[0] == 404 and app.reveal("work/leak.txt")[0] == 404
    app.chat("bbbbbbbb-2222-4222-8222-222222222222", "Two")
    chat = app.dirs.chat("bbbbbbbb-2222-4222-8222-222222222222")
    shutil.rmtree(chat)
    chat.symlink_to(outside)
    assert app.reveal("leak.txt", conv="bbbbbbbb-2222-4222-8222-222222222222")[0] == 404


def test_a_hard_linked_file_and_a_fifo_are_refused(app: Revealer):
    real = put(app, "work/real.txt")
    os.link(real, app.dirs.chat(A) / "work" / "twin.txt")
    os.mkfifo(app.dirs.chat(A) / "work" / "pipe")
    assert app.reveal("work/real.txt")[0] == 404 and app.reveal("work/twin.txt")[0] == 404 and app.reveal("work/pipe")[0] == 404


def test_a_file_swapped_for_a_link_between_listing_and_revealing_is_refused(app: Revealer, tmp_path: Path):
    put(app, "work/doc.txt")
    assert app.reveal("work/doc.txt")[0] == 200
    (app.dirs.chat(A) / "work" / "doc.txt").unlink()
    (app.dirs.chat(A) / "work" / "doc.txt").symlink_to(tmp_path)
    assert app.reveal("work/doc.txt")[0] == 404


def test_unicode_names_in_both_forms_reveal_the_real_name(app: Revealer):
    name = "café ☃.txt"
    path = put(app, f"work/{name}")
    status, body = app.reveal(f"work/{name}")
    assert status == 200 and os.path.samefile(body["path"], path)
    decomposed = unicodedata.normalize("NFD", name)
    assert app.reveal(f"work/{decomposed}")[0] in (200, 404)  # the volume decides whether the other form is the same file; never a 500


def test_the_route_is_post_only_and_a_get_is_not_found(app: Revealer):
    status, _ = app.get(f"/api/artifacts/reveal?chat={A}&path=work")
    assert status in (404, 405)



def test_the_answer_names_the_chats_own_folder_for_the_desktop_recheck(app: Revealer):
    put(app, "work/a.md")
    status, answer = app.reveal("work/a.md")
    assert status == 200 and answer["chatRoot"] == os.path.realpath(app.dirs.chat(A))
    assert answer["path"].startswith(answer["chatRoot"] + os.sep)


def test_a_body_above_the_cap_is_a_413_before_it_is_read_and_one_at_the_cap_is_answered(app: Revealer):
    from chatstore.chat_reveal import MAX_BODY

    put(app, "work/a.md")
    conn = http.client.HTTPConnection("127.0.0.1", app.server.server_port, timeout=5)
    conn.putrequest("POST", "/api/artifacts/reveal")
    for name, value in {"content-type": "application/json", "x-bridge-token": PAIR, "content-length": str(5 * 1024 * 1024)}.items():
        conn.putheader(name, value)
    conn.endheaders()  # the answer comes from the header alone: the 5 MB body is never read, so none is sent
    reply = conn.getresponse()
    assert reply.status == 413 and "too big" in json.load(reply)["error"]
    conn.close()
    exact = {"chat": A, "path": "work/a.md", "pad": ""}
    exact["pad"] = "x" * (MAX_BODY - len(json.dumps(exact)))
    assert len(json.dumps(exact).encode()) == MAX_BODY
    assert app.reveal("", body=exact)[0] == 200
    exact["pad"] += "x"
    assert app.reveal("", body=exact)[0] == 413


def test_the_page_token_alone_is_still_a_403_not_a_413(app: Revealer):
    status, _ = app.reveal("", page=True, desktop=False, body={"chat": A, "path": "x", "pad": "x" * 10000})
    assert status == 403


@pytest.mark.parametrize("length", ["\xb2", "abc", "-1", "1.5"])
def test_a_content_length_that_is_not_a_plain_number_is_a_400_never_a_500(app: Revealer, length: str):
    conn = http.client.HTTPConnection("127.0.0.1", app.server.server_port, timeout=5)
    conn.putrequest("POST", "/api/artifacts/reveal")
    for name, value in {"content-type": "application/json", "x-bridge-token": PAIR}.items():
        conn.putheader(name, value)
    conn.putheader("content-length", length)
    conn.endheaders()
    assert conn.getresponse().status == 400
    conn.close()
