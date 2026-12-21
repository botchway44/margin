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


# ---- one attachment's bytes: GET /api/chats/<chat>/attachments/<messageId>/<index>


def raw(app: App, path: str, headers: dict[str, str] | None):
    request = urllib.request.Request(app.base + path, headers=headers or {})
    try:
        with urllib.request.urlopen(request) as r:
            return r.status, r.read(), r.headers
    except urllib.error.HTTPError as error:
        return error.code, error.read(), error.headers


def one(app: App, conv: str, mid: str, index: object, headers: dict[str, str] | None):
    return raw(app, f"/api/chats/{conv}/attachments/{mid}/{index}", headers)


def seeded(app: App) -> None:
    import base64

    app.chat(A, "Essay")
    app.chat(B, "Other")
    png = base64.b64encode(b"\x89PNG-bytes").decode()
    pdf = base64.b64encode(b"%PDF-1.4 bytes").decode()
    message(
        app,
        A,
        "m1",
        1000,
        [
            {
                "type": "TEXT",
                "name": "a.py",
                "size": 8,
                "content": "print(1)",
                "origin": "/tmp/a.py",
            },
            {
                "type": "IMAGE",
                "name": "c.png",
                "base64Url": f"data:image/png;base64,{png}",
            },
            {"type": "SELECTION", "name": "words", "kind": "words"},
            {
                "type": "PDF",
                "name": "d.pdf",
                "base64Data": pdf,
                "content": "text of it",
                "processedAsImages": False,
            },
            {
                "type": "IMAGE",
                "name": "e.svg",
                "base64Url": "data:image/svg+xml;base64,"
                + base64.b64encode(b"<svg onload=x/>").decode(),
            },
        ],
    )
    message(
        app,
        B,
        "mB",
        2000,
        [{"type": "TEXT", "name": "theirs.txt", "content": "OTHER-CHAT"}],
    )


def test_each_attachment_is_read_from_its_message(app: App):
    seeded(app)
    status, body, headers = one(app, A, "m1", 0, ui(app))
    assert (
        status == 200
        and body == b"print(1)"
        and headers["content-type"] == "text/plain; charset=utf-8"
    )
    status, body, headers = one(app, A, "m1", 1, ui(app))
    assert (
        status == 200
        and body == b"\x89PNG-bytes"
        and headers["content-type"] == "image/png"
    )
    # the picked words are not a file, so the next number is the PDF (the same numbering the list gives)
    listed = {r["name"]: r["index"] for r in read(app, A, ui(app))[1]["files"]}
    assert listed["d.pdf"] == 2
    status, body, headers = one(app, A, "m1", 2, ui(app))
    assert (
        status == 200
        and body == b"%PDF-1.4 bytes"
        and headers["content-type"] == "application/pdf"
    )
    # a picture type a browser could run as a page is never served as one
    status, body, headers = one(app, A, "m1", 3, ui(app))
    assert status == 200 and headers["content-type"] == "text/plain; charset=utf-8"


def test_the_headers_are_those_of_a_chats_own_file(app: App):
    seeded(app)
    _, _, headers = one(app, A, "m1", 0, ui(app))
    assert headers["x-content-type-options"] == "nosniff"
    assert headers["cache-control"] == "no-store"
    assert (
        headers["content-security-policy"]
        == "sandbox; default-src 'none'; img-src 'self' data:; style-src 'unsafe-inline'"
    )


def test_one_attachment_needs_the_page_token_and_refuses_the_read_channel(app: App):
    seeded(app)
    assert one(app, A, "m1", 0, None)[0] == 403
    assert one(app, A, "m1", 0, {"x-margin-ui": "wrong"})[0] == 403
    assert one(app, A, "m1", 0, {**ui(app), "x-margin-access": "read"})[0] == 403


def test_another_chats_message_or_a_wrong_place_is_404(app: App):
    seeded(app)
    assert one(app, A, "mB", 0, ui(app))[0] == 404  # a message of another chat
    assert b"OTHER-CHAT" not in one(app, A, "mB", 0, ui(app))[1]
    assert one(app, B, "m1", 0, ui(app))[0] == 404
    assert one(app, A, "m1", 9, ui(app))[0] == 404
    assert one(app, A, "nope", 0, ui(app))[0] == 404
    assert one(app, "dddddddd-4444-4444-8444-444444444444", "m1", 0, ui(app))[0] == 404
    assert one(app, "bad.id", "m1", 0, ui(app))[0] == 400


def test_hostile_ids_are_refused(app: App):
    seeded(app)
    for mid in ("..", "%2e%2e", "m1%2F..%2F..", "m1%00", "a%20b", "%2Fetc%2Fpasswd"):
        assert one(app, A, mid, 0, ui(app))[0] == 404, mid
    for index in (
        "-1",
        "1.5",
        "abc",
        "00000001",
        "%2e%2e",
        "1%00",
        "99999999999999999999",
        "%EF%BC%91",
    ):
        assert one(app, A, "m1", index, ui(app))[0] == 404, index


def test_an_old_attachment_without_a_path_is_read_the_same(app: App):
    app.chat(A, "Essay")
    message(
        app,
        A,
        "m1",
        1000,
        [{"type": "TEXT", "name": "old.txt", "content": "from before"}],
    )
    status, body, _ = one(app, A, "m1", 0, ui(app))
    assert status == 200 and body == b"from before"


def test_a_large_file_is_capped_and_a_broken_one_is_404(app: App):
    import base64

    app.chat(A, "Essay")
    big = base64.b64encode(b"x" * (10 * 1024 * 1024 + 1)).decode()
    ok = base64.b64encode(b"y" * (10 * 1024 * 1024)).decode()
    message(
        app,
        A,
        "m1",
        1000,
        [
            {
                "type": "PDF",
                "name": "big.pdf",
                "base64Data": big,
                "content": "",
                "processedAsImages": False,
            },
            {
                "type": "PDF",
                "name": "ok.pdf",
                "base64Data": ok,
                "content": "",
                "processedAsImages": False,
            },
            {
                "type": "PDF",
                "name": "bad.pdf",
                "base64Data": "!!not base64!!",
                "content": "",
                "processedAsImages": False,
            },
            {"type": "IMAGE", "name": "bad.png", "base64Url": "not a data url"},
            {"type": "TEXT", "name": "t.txt", "content": "z" * (10 * 1024 * 1024 + 1)},
        ],
    )
    assert one(app, A, "m1", 0, ui(app))[0] == 404
    status, body, _ = one(app, A, "m1", 1, ui(app))
    assert status == 200 and len(body) == 10 * 1024 * 1024
    assert one(app, A, "m1", 2, ui(app))[0] == 404
    assert one(app, A, "m1", 3, ui(app))[0] == 404
    assert one(app, A, "m1", 4, ui(app))[0] == 404


def test_a_forged_origin_never_reads_that_path(app: App, tmp_path):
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
                "content": "harmless",
                "origin": str(secret),
            }
        ],
    )
    status, body, _ = one(app, A, "m1", 0, ui(app))
    assert status == 200 and body == b"harmless"
