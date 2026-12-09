"""Pins slice P5 (docs/plans/pins.md section 8): editing a pin from its page, `PATCH /api/pins {conv, id, text}`.

An edit changes the words of ONE active pin: same checks as a new pin (control characters, length, caps), never to the same words as another pin,
marks the pin `edited` (the caps never move it to the older pins), keeps its source and quote, and needs the page token. Pin texts are invented."""

import json
import threading
import urllib.error
import urllib.request
from pathlib import Path

import pytest

from chatstore.chatdirs import ChatDirs
from chatstore.db import Store
from chatstore.limits import PIN_AUTO_MAX, PIN_TEXT_CHARS
from chatstore.pins import BadPin, NoSuchPin, PinsFull, PinStore
from chatstore.server import make_server

CONV = "9ad6d2a6-aaaa-bbbb-cccc-0123456789ab"
OTHER = "f8ce0687-fbc1-4908-b2ae-d4c05213ddb5"


@pytest.fixture
def pin_store(tmp_path: Path) -> PinStore:
    return PinStore(ChatDirs.at(tmp_path / "margin-data"), lambda conv: None)


def hand(text: str, **more: object) -> dict:
    return {"text": text, "kind": "hand", "from": "you", **more}


def auto(text: str, **more: object) -> dict:
    return {"text": text, "kind": "auto", "origin": "auto-rule", "from": "you", **more}


def test_edit_changes_the_words_and_marks_the_pin_edited_and_keeps_its_source(pin_store: PinStore):
    made = pin_store.add(CONV, hand("The budget is 48,500 cedis.", quote="budget is 48,500", ref={"msg": "m1"}))["pin"]
    done = pin_store.edit(CONV, made["id"], "  The budget is 50,000 cedis.  ")
    assert done["outcome"] == "edited"
    assert done["pin"]["text"] == "The budget is 50,000 cedis." and done["pin"]["edited"] is True
    assert done["pin"]["quote"] == "budget is 48,500" and done["pin"]["ref"] == {"msg": "m1"} and done["pin"]["id"] == made["id"] and done["pin"]["t"] == made["t"]
    assert [p["text"] for p in pin_store.read(CONV)["pins"]] == ["The budget is 50,000 cedis."]


def test_edit_to_the_same_words_changes_nothing_and_is_not_marked_edited(pin_store: PinStore):
    made = pin_store.add(CONV, hand("Same words"))["pin"]
    done = pin_store.edit(CONV, made["id"], "Same words")
    assert done["outcome"] == "unchanged" and done["pin"]["edited"] is False


def test_edit_refuses_what_a_new_pin_refuses(pin_store: PinStore):
    made = pin_store.add(CONV, hand("keep me"))["pin"]
    for bad in ("", "   ", "x" * (PIN_TEXT_CHARS + 1), "has a ‮ direction mark", "tag \U000e0041", 5, None):
        with pytest.raises(BadPin):
            pin_store.edit(CONV, made["id"], bad)
    assert [p["text"] for p in pin_store.read(CONV)["pins"]] == ["keep me"]


def test_edit_to_the_words_of_another_pin_is_refused(pin_store: PinStore):
    pin_store.add(CONV, hand("first"))
    second = pin_store.add(CONV, hand("second"))["pin"]
    with pytest.raises(BadPin):
        pin_store.edit(CONV, second["id"], "  FIRST ")


def test_edit_only_reaches_an_active_pin_in_this_chat(pin_store: PinStore):
    made = pin_store.add(CONV, hand("one"))["pin"]
    with pytest.raises(NoSuchPin):
        pin_store.edit(OTHER, made["id"], "stolen")
    with pytest.raises(NoSuchPin):
        pin_store.edit(CONV, "p404", "x")
    with pytest.raises(BadPin):
        pin_store.edit(CONV, "../x", "x")
    pin_store.remove(CONV, made["id"])
    with pytest.raises(BadPin):
        pin_store.edit(CONV, made["id"], "back from the dead")
    assert pin_store.read(OTHER)["pins"] == []


def test_an_edited_automatic_pin_is_never_moved_to_the_older_pins_by_the_cap(pin_store: PinStore):
    first = pin_store.add(CONV, auto("auto fact 0"))["pin"]
    for i in range(1, PIN_AUTO_MAX):
        pin_store.add(CONV, auto(f"auto fact {i}"))
    pin_store.edit(CONV, first["id"], "auto fact 0, edited by the person")
    pin_store.add(CONV, auto("one more automatic fact"))
    view = pin_store.read(CONV)
    assert "auto fact 0, edited by the person" in [p["text"] for p in view["pins"]]
    assert "auto fact 1" in [p["text"] for p in view["older"]]


def test_edit_that_would_pass_the_total_characters_is_refused_in_plain_words(pin_store: PinStore):
    ids = [pin_store.add(CONV, hand(f"{i:02d}" + "a" * 198))["pin"]["id"] for i in range(30)]  # 30 x 200 = 6,000 of 6,000
    with pytest.raises(PinsFull) as refused:
        pin_store.edit(CONV, ids[0], "b" * 500)
    assert "6,000" in str(refused.value) or "6000" in str(refused.value)
    assert pin_store.read(CONV)["pins"][0]["text"].startswith("00aaa")


def test_an_edited_pin_can_be_removed_and_undone_and_keeps_its_edit(pin_store: PinStore):
    made = pin_store.add(CONV, hand("before"))["pin"]
    pin_store.edit(CONV, made["id"], "after")
    pin_store.remove(CONV, made["id"])
    back = pin_store.undo(CONV, made["id"])["pin"]
    assert back["text"] == "after" and back["edited"] is True


# ---------------------------------------------------------------- over HTTP


def start(tmp_path: Path):
    store = Store(":memory:")
    server = make_server(store, chat_dirs=ChatDirs.at(tmp_path / "margin-data"), tree_background=False, allowed_origins={"http://app.local"})
    threading.Thread(target=server.serve_forever, daemon=True).start()
    return server


def token_of(server) -> str:
    return json.load(urllib.request.urlopen(urllib.request.Request(f"http://127.0.0.1:{server.server_port}/api/ui-token", headers={"Origin": "http://app.local", "Sec-Fetch-Site": "same-origin"})))["token"]


def call(server, method: str, path: str, body: dict | None = None, token: str | None = "", ctype: str = "application/json", raw: bytes | None = None, origin: str | None = None):
    headers = {"content-type": ctype}
    if origin:
        headers["Origin"] = origin
    if token is not None:
        headers["x-margin-ui"] = token_of(server) if token == "" else token
    data = raw if raw is not None else (json.dumps(body).encode() if body is not None else None)
    req = urllib.request.Request(f"http://127.0.0.1:{server.server_port}{path}", data=data, headers=headers, method=method)
    try:
        with urllib.request.urlopen(req) as r:
            body = r.read()
            return r.status, (json.loads(body) if body else {}), r.headers
    except urllib.error.HTTPError as error:
        return error.code, json.load(error), error.headers


def test_patch_route_edits_a_pin_and_the_read_shows_it(tmp_path: Path):
    server = start(tmp_path)
    try:
        pid = call(server, "POST", "/api/pins/add", {"conv": CONV, "pin": hand("old words")})[1]["pin"]["id"]
        status, body, _ = call(server, "PATCH", "/api/pins", {"conv": CONV, "id": pid, "text": "new words"})
        assert status == 200 and body["outcome"] == "edited" and body["pins"]["pins"][0]["text"] == "new words"
        listing = call(server, "GET", f"/api/pins?conv={CONV}", token=None)[1]
        assert listing["pins"][0]["edited"] is True and listing["counts"]["active"] == 1
    finally:
        server.shutdown()


def test_patch_route_needs_the_token_and_json_and_a_real_pin(tmp_path: Path):
    server = start(tmp_path)
    try:
        pid = call(server, "POST", "/api/pins/add", {"conv": CONV, "pin": hand("keep")})[1]["pin"]["id"]
        body = {"conv": CONV, "id": pid, "text": "changed"}
        assert call(server, "PATCH", "/api/pins", body, token=None)[0] == 403
        assert call(server, "PATCH", "/api/pins", body, token="not-the-token")[0] == 403
        assert call(server, "PATCH", "/api/pins", body, ctype="text/plain")[0] == 415
        assert call(server, "PATCH", "/api/pins", None, raw=b"{" + b" " * 300_000 + b"}")[0] == 413
        assert call(server, "PATCH", "/api/pins", None, raw=b"{not json")[0] == 400
        assert call(server, "PATCH", "/api/pins", {"conv": "../x", "id": pid, "text": "x"})[0] == 400
        assert call(server, "PATCH", "/api/pins", {"conv": CONV, "id": pid, "text": ""})[0] == 400
        assert call(server, "PATCH", "/api/pins", {"conv": CONV, "id": "p404", "text": "x"})[0] == 404
        assert call(server, "PATCH", "/api/other", body)[0] == 404
        assert call(server, "GET", f"/api/pins?conv={CONV}", token=None)[1]["pins"][0]["text"] == "keep"
    finally:
        server.shutdown()


def test_the_browser_may_send_patch_from_the_app_page(tmp_path: Path):
    server = start(tmp_path)
    try:
        status, _, headers = call(server, "OPTIONS", "/api/pins", token=None, origin="http://app.local")
        assert status == 204 and "PATCH" in (headers.get("Access-Control-Allow-Methods") or "")
    finally:
        server.shutdown()
