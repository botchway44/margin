"""GET /api/chats/<chat>/attachments: the files attached in ONE chat and where each was taken from (display only). Real routes over throwaway folders."""

import urllib.error
import urllib.request

import pytest
from test_workspace_routes import A, App, B

from chatstore import chat_attachments

HOSTILE = "\x1b[31m~/Do\x07cs/\nre\u202eport.txt\x00"


@pytest.fixture
def app(tmp_path):
    made = App(tmp_path)
    yield made
    made.server.shutdown()


def message(app: App, conv: str, mid: str, stamp: int, extra: list[object]) -> None:
    app.store.put(
        "messages",
        [
            {
                "id": mid,
                "convId": conv,
                "type": "message",
                "timestamp": stamp,
                "role": "user",
                "content": "hi",
                "parent": None,
                "children": [],
                "extra": extra,
            }
        ],
    )


def read(app: App, conv: str, headers: dict[str, str] | None):
    return app.get(f"/api/chats/{conv}/attachments", headers)


def ui(app: App) -> dict[str, str]:
    return {"x-margin-ui": app.token}


def test_lists_this_chats_files_with_their_recorded_origin(app: App):
    app.chat(A, "Essay")
    app.chat(B, "Other")
    home = str(app.home)
    message(
        app,
        A,
        "m1",
        1000,
        [
            {
                "type": "TEXT",
                "name": "a.txt",
                "size": 3,
                "content": "abc",
                "origin": f"{home}/Documents/School/a.txt",
            },
            {
                "type": "IMAGE",
                "name": "c.png",
                "size": 5,
                "base64Url": "data:image/png;base64,AAAA",
                "origin": "/Volumes/Disk/c.png",
            },
        ],
    )
    message(
        app,
        A,
        "m2",
        2000,
        [
            {"type": "TEXT", "name": "old.txt", "size": 1, "content": "x"},
            {"type": "SELECTION", "name": "words", "kind": "words"},
        ],
    )
    message(
        app,
        B,
        "m3",
        3000,
        [
            {
                "type": "TEXT",
                "name": "secret.txt",
                "size": 1,
                "content": "x",
                "origin": f"{home}/secret.txt",
            }
        ],
    )
    status, body = read(app, A, ui(app))
    assert status == 200 and body["total"] == 3
    rows = {r["name"]: r for r in body["files"]}
    assert set(rows) == {"a.txt", "c.png", "old.txt"}
    assert (
        rows["a.txt"]["origin"] == "~/Documents/School/a.txt"
        and rows["a.txt"]["folder"] == "School"
        and rows["a.txt"]["messageId"] == "m1"
        and rows["a.txt"]["index"] == 0
    )
    assert (
        rows["c.png"]["origin"] == "/Volumes/Disk/c.png"
        and rows["c.png"]["folder"] == "Disk"
        and rows["c.png"]["index"] == 1
    )
    assert (
        rows["old.txt"]["origin"] is None and rows["old.txt"]["folder"] is None
    )  # an old attachment: never a made-up path
    assert next(r["name"] for r in body["files"]) == "old.txt"  # newest first
    assert str(app.home) not in str(body)  # the home folder is never in the answer


def test_the_page_token_is_needed(app: App):
    app.chat(A, "Essay")
    assert read(app, A, None)[0] == 403
    assert read(app, A, {"x-margin-ui": "wrong"})[0] == 403


def test_the_read_channel_is_refused(app: App):
    app.chat(A, "Essay")
    status, body = read(app, A, {**ui(app), "x-margin-access": "read"})
    assert status == 403 and "read-only" in body["error"]


def test_an_unknown_or_bad_chat(app: App):
    assert read(app, "dddddddd-4444-4444-8444-444444444444", ui(app))[0] == 404
    assert read(app, "bad.id", ui(app))[0] == 400


def test_a_private_chat_lists_only_its_own(app: App):
    """A chat of its own (no project) lists its files, and nothing of another chat."""
    app.chat(A, "Own")
    app.chat(B, "Own too")
    message(
        app,
        A,
        "m1",
        1000,
        [
            {
                "type": "TEXT",
                "name": "mine.txt",
                "size": 1,
                "content": "x",
                "origin": f"{app.home}/mine.txt",
            }
        ],
    )
    message(
        app,
        B,
        "m2",
        2000,
        [{"type": "TEXT", "name": "theirs.txt", "size": 1, "content": "x"}],
    )
    body = read(app, A, ui(app))[1]
    assert [r["name"] for r in body["files"]] == ["mine.txt"] and body["files"][0][
        "folder"
    ] == "~"


def test_a_hostile_origin_is_cleaned_before_it_is_shown(app: App):
    app.chat(A, "Essay")
    message(
        app,
        A,
        "m1",
        1000,
        [
            {
                "type": "TEXT",
                "name": "a.txt",
                "size": 1,
                "content": "x",
                "origin": "/tmp/\x1b[2Jevil\n\x07\u202e/a.txt\x00",
            },
            {
                "type": "TEXT",
                "name": "b.txt",
                "size": 1,
                "content": "x",
                "origin": ["/etc/passwd"],
            },
            {
                "type": "TEXT",
                "name": "c.txt",
                "size": 1,
                "content": "x",
                "origin": "relative/not/absolute.txt",
            },
        ],
    )
    rows = {r["name"]: r for r in read(app, A, ui(app))[1]["files"]}
    assert (
        rows["a.txt"]["origin"] == "/tmp/evil/a.txt"
        and rows["a.txt"]["folder"] == "evil"
    )
    assert rows["b.txt"]["origin"] is None and rows["c.txt"]["origin"] is None
    assert chat_attachments.clean(HOSTILE) == "~/Docs/report.txt"
    assert chat_attachments.clean("\x1b[31m\x1b[0m") is None


def test_a_forged_origin_opens_nothing(app: App, tmp_path):
    """The origin is text for the screen. No route takes it, and a file at that path is never read: its content never appears."""
    app.chat(A, "Essay")
    secret = tmp_path / "secret.txt"
    secret.write_text("TOP-SECRET-CONTENT")
    message(
        app,
        A,
        "m1",
        1000,
        [
            {
                "type": "TEXT",
                "name": "a.txt",
                "size": 1,
                "content": "harmless",
                "origin": str(secret),
            }
        ],
    )
    body = read(app, A, ui(app))[1]
    assert "TOP-SECRET-CONTENT" not in str(body) and "harmless" not in str(body)
    for route in ("/api/chats/%s/attachments?path=%s", "/api/chats/%s/file?path=%s"):
        request = urllib.request.Request(
            app.base + route % (A, secret), headers=ui(app)
        )
        try:
            with urllib.request.urlopen(request) as r:
                assert "TOP-SECRET-CONTENT" not in r.read().decode()
        except urllib.error.HTTPError:
            pass


def test_shown_handles_each_shape(tmp_path):
    home = tmp_path / "h"
    assert chat_attachments.shown(f"{home}/a.txt", home) == ("~/a.txt", "~")
    assert chat_attachments.shown(f"{home}/x/y/a.txt", home) == ("~/x/y/a.txt", "y")
    assert chat_attachments.shown(f"{home}x/a.txt", home) == (
        f"{home}x/a.txt",
        "hx",
    )  # a sibling folder is not the home folder
    assert chat_attachments.shown("/a.txt", home) == ("/a.txt", "/")
    assert chat_attachments.shown("C:\\Users\\me\\a.txt", home) == (
        "C:\\Users\\me\\a.txt",
        "me",
    )
    assert chat_attachments.shown(None, home) == (
        None,
        None,
    ) and chat_attachments.shown("", home) == (None, None)
