"""The Files view of one chat (chat_artifacts.py): GET /api/artifacts?chat= lists ONLY that chat's files (and, in a project, the other chats' as a second
group); GET /api/artifacts/file?path=@chat/<id>/<rel> opens one under the same fence as the sandbox's. Real routes over throwaway folders."""

import os
import threading
import time
import urllib.error
import urllib.parse
import urllib.request
from pathlib import Path

import pytest
from test_workspace_routes import A, B, App

C = "cccccccc-3333-4333-8333-333333333333"


@pytest.fixture
def app(tmp_path: Path):
    made = App(tmp_path)
    yield made
    made.server.shutdown()


def put(app: App, conv: str, rel: str, text: str = "x") -> Path:
    path = app.dirs.chat(conv) / rel
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(text)
    return path


def raw(app: App, path: str) -> tuple[int, bytes]:
    try:
        with urllib.request.urlopen(app.base + "/api/artifacts/file?path=" + urllib.parse.quote(path)) as r:
            return r.status, r.read()
    except urllib.error.HTTPError as error:
        return error.code, error.read()


def test_a_chat_lists_only_its_own_files(app: App):
    app.chat(A, "One")
    app.chat(B, "Two")
    put(app, A, "work/report.md", "# A")
    put(app, B, "work/other.csv", "a,b")
    status, body = app.get(f"/api/artifacts?chat={A}")
    assert status == 200 and body["project"] is None
    assert {f["rel"] for f in body["files"]} == {"work/f.txt", "work/report.md"}
    assert {f["path"] for f in body["files"]} == {f"@chat/{A}/work/f.txt", f"@chat/{A}/work/report.md"}
    assert "other.csv" not in str(body)


def test_the_apps_own_files_are_not_files_of_the_chat(app: App):
    app.chat(A, "One")
    for own in ("rules.md", "progress.md", "pins.jsonl", "notebook/index.md", "episodes/e.md", "CHAT.md", "jobs/j/job.json", ".versions/x"):
        put(app, A, own)
    put(app, A, "old-note.txt")  # a file an older chat made at the top of its folder stays a file
    rels = {f["rel"] for f in app.get(f"/api/artifacts?chat={A}")[1]["files"]}
    assert rels == {"work/f.txt", "old-note.txt"}


def test_a_new_chat_and_hostile_ids_give_nothing(app: App):
    assert app.get(f"/api/artifacts?chat={C}")[1] == {"files": [], "project": None}
    for bad in ("..", "..%2F..%2Fetc", "a%2Fb", "x" * 200, ""):
        assert app.get(f"/api/artifacts?chat={bad}")[0] == 400
    assert app.get("/api/artifacts")[1] == {"files": [], "root": None}  # no `chat`: the whole sandbox (none here)


def test_a_project_chat_adds_the_projects_files_as_a_second_group(app: App):
    app.chat(A, "Essay")
    app.chat(B, "Notes")
    app.chat(C, "Loose")
    ws = app.post("/api/workspaces/create", {"name": "School"})[1]["id"]
    for conv in (A, B):
        assert app.post("/api/workspaces/move", {"conv": conv, "to": ws})[0] == 200
    put(app, B, "work/paper.pdf", "p")
    put(app, C, "work/secret.txt", "s")
    body = app.get(f"/api/artifacts?chat={A}")[1]
    assert {f["rel"] for f in body["files"]} == {"work/f.txt"}
    assert body["project"]["name"] == "School"
    group = body["project"]["files"]
    assert {(f["rel"], f["chatId"], f["chatName"]) for f in group} == {("work/f.txt", B, "Notes"), ("work/paper.pdf", B, "Notes")}
    assert "secret.txt" not in str(body)
    assert app.get(f"/api/artifacts?chat={C}")[1]["project"] is None


def test_opening_a_chat_file_and_the_fence(app: App, tmp_path: Path):
    app.chat(A, "One")
    put(app, A, "work/report.md", "# hello")
    assert raw(app, f"@chat/{A}/work/report.md") == (200, b"# hello")
    (tmp_path / "outside.txt").write_text("no")
    os.symlink(tmp_path / "outside.txt", app.dirs.chat(A) / "work" / "link.txt")
    os.link(tmp_path / "outside.txt", app.dirs.chat(A) / "work" / "hard.txt")
    put(app, A, "rules.md", "private")
    put(app, A, "work/.hidden", "h")
    for bad in (f"@chat/{A}/work/link.txt", f"@chat/{A}/work/hard.txt", f"@chat/{A}/rules.md", f"@chat/{A}/notebook/x", f"@chat/{A}/work/.hidden",
                f"@chat/{A}/work/../../../outside.txt", f"@chat/{A}/../{B}/work/f.txt", f"@chat/{A}//etc/passwd", "@chat/../x/y", f"@chat/{C}/work/f.txt", f"@chat/{A}"):
        assert raw(app, bad)[0] == 404, bad
    rows = {f["rel"] for f in app.get(f"/api/artifacts?chat={A}")[1]["files"]}
    assert "work/link.txt" not in rows and "work/hard.txt" not in rows and "rules.md" not in rows


def test_the_listing_is_capped_and_newest_first(app: App):
    app.chat(A, "Many")
    for i in range(75):
        os.utime(put(app, A, f"work/f{i:02}.txt"), (1_700_000_000 + i, 1_700_000_000 + i))
    rows = app.get(f"/api/artifacts?chat={A}")[1]["files"]
    assert len(rows) == 60 and rows[0]["rel"] == "work/f.txt" and rows[1]["rel"] == "work/f74.txt"
    times = [r["modified"] for r in rows]
    assert times == sorted(times, reverse=True)


def test_a_plain_path_is_still_the_sandbox(app: App):
    assert raw(app, "report.md")[0] == 404  # no sandbox here: the old path format keeps meaning the sandbox, never a chat


def test_a_dotted_path_cannot_reach_the_apps_own_files(app: App):
    """Review findings 1 and 2: `work/../rules.md`, `./CHAT.md` and a link inside the folder to rules.md must not open the chat's private files."""
    app.chat(A, "One")
    for own in ("rules.md", "CHAT.md", "pins.jsonl", "notebook/index.md"):
        put(app, A, own, "PRIVATE")
    os.symlink("../rules.md", app.dirs.chat(A) / "work" / "r.txt")
    os.symlink("../notebook", app.dirs.chat(A) / "work" / "nb")
    for bad in ("work/../rules.md", "./rules.md", "./CHAT.md", "work/../notebook/index.md", "work/../pins.jsonl", "work/./f.txt", "work//f.txt", "work/r.txt", "work/nb/index.md", "rules.md"):
        status, body = raw(app, f"@chat/{A}/{bad}")
        assert status == 404 and b"PRIVATE" not in body, bad
    assert raw(app, f"@chat/{A}/work/f.txt")[0] == 200


def test_a_very_long_or_odd_path_is_a_404_not_a_500(app: App):
    app.chat(A, "One")
    for bad in ("x" * 5000, "work/" + "y" * 400, "/".join(["d"] * 60) + "/f.txt", "work/a\x01b"):
        assert raw(app, f"@chat/{A}/{bad}")[0] == 404, bad[:30]
    assert raw(app, f"@chat/{A}/work")[0] == 404  # a folder is not a file


def test_a_missing_chat_param_is_the_sandbox_and_an_empty_one_is_refused(app: App):
    assert app.get("/api/artifacts?chat=")[0] == 400
    assert app.get("/api/artifacts")[0] == 200


def test_the_project_group_reads_the_most_recent_chats_first(app: App, monkeypatch):
    import chatstore.chat_artifacts as ca

    monkeypatch.setattr(ca, "MAX_PROJECT_CHATS", 1)
    app.chat(A, "Open")
    app.chat(B, "Zebra")  # last alphabetically
    app.chat(C, "Apple")
    ws = app.post("/api/workspaces/create", {"name": "P"})[1]["id"]
    for conv in (A, B, C):
        app.post("/api/workspaces/move", {"conv": conv, "to": ws})
    app.store.put("conversations", [{"id": B, "name": "Zebra", "lastModified": 1_800_000_000_000, "workspaceId": ws}, {"id": C, "name": "Apple", "lastModified": 1_600_000_000_000, "workspaceId": ws}])
    group = app.get(f"/api/artifacts?chat={A}")[1]["project"]["files"]
    assert {f["chatName"] for f in group} == {"Zebra"}  # the cut keeps the newest chat, not the first by name


@pytest.mark.parametrize("name", ["pins.jsonl", "Pins.jsonl", "PINS.jsonl", "pins.jsonl.tmp", "Pins.jsonl.tmp", "PINS.jsonl.tmp", "pins.older.jsonl", "PINS.OLDER.JSONL", "Rules.md", "NOTES.MD", "Progress.md", "chat.md", "NoteBook/index.md", "EPISODES/e.md"])
def test_private_names_are_private_in_every_letter_case(app: App, name: str):
    """A disk that ignores case (the Mac's) must not let `Pins.jsonl.tmp` reach `pins.jsonl.tmp`: nothing the app keeps is listed or opened."""
    app.chat(A, "One")
    put(app, A, name.lower(), "PRIVATE")
    assert raw(app, f"@chat/{A}/{name}")[0] == 404
    assert "PRIVATE" not in str(app.get(f"/api/artifacts?chat={A}")[1])


def test_a_file_swapped_for_a_link_while_listing_never_shows_the_private_text(app: App):
    """The listing decides on a file without following links and reads its preview later: a model swapping `work/sw.md` between a plain file and a link
    to ../rules.md must never get the private text into a preview (the preview is read through the open file, never through a name that can change)."""
    app.chat(A, "One")
    put(app, A, "rules.md", "SECRET-rules private text")
    plain = app.dirs.chat(A) / "work" / "sw.md"
    stop = threading.Event()

    def swap() -> None:
        while not stop.is_set():
            try:
                plain.unlink(missing_ok=True)
                plain.write_text("harmless")
                plain.unlink()
                os.symlink("../rules.md", plain)
            except OSError:
                pass

    thread = threading.Thread(target=swap, daemon=True)
    thread.start()
    leaked = looked = 0
    try:
        deadline = time.time() + 3
        while time.time() < deadline:
            status, body = app.get(f"/api/artifacts?chat={A}")
            assert status == 200, body  # a file changing under the listing never fails it
            for row in body["files"]:
                looked += row["name"] == "sw.md"
                leaked += "SECRET" in row["preview"]
    finally:
        stop.set()
        thread.join()
    assert looked > 0 and leaked == 0


def test_a_disk_error_on_one_file_never_fails_the_listing_or_the_open(app: App, monkeypatch):
    """Forced, not raced: whatever OSError the preview read raises (ELOOP, ENOENT, EMLINK, a failed close ...), the row is kept with no preview and an open is a 404."""
    import errno

    import chatstore.artifacts as art

    app.chat(A, "One")
    put(app, A, "work/a.md", "# fine")

    def broken(*args, **kwargs):
        raise OSError(errno.EMLINK, "too many links")

    monkeypatch.setattr(art, "read_nofollow", broken)
    status, body = app.get(f"/api/artifacts?chat={A}")
    assert status == 200 and {f["rel"] for f in body["files"]} == {"work/f.txt", "work/a.md"} and all(f["preview"] == "" for f in body["files"])
    assert raw(app, f"@chat/{A}/work/a.md")[0] == 404
