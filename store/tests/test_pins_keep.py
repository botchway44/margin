"""W5 / pins P8: Keep for this project, Keep for all chats. A press copies a pin's words up once; nothing moves without it."""

from __future__ import annotations

import json
import threading
import urllib.error
import urllib.request
from pathlib import Path

import pytest
from memeval import arm_w
from test_workspace_isolation import Served as _Served

from chatstore import pins_keep
from chatstore.prefs import Prefs
from chatstore.server import make_server
from chatstore.pins import NoSuchPin, PinsFull, PinStore


class Served(_Served):
    """The same world, with the page's origin allowed so the page token can be fetched."""

    def __init__(self, world: arm_w.WorldW) -> None:
        self.world = world
        data = world.dirs.root
        self.server = make_server(world.store, chat_dirs=world.dirs, notes_dir=data / "workspaces", prefs=Prefs(data / "prefs.json"), workspace_file=data / "workspace.json",
                                  data_root=data, home=world.home, tree_background=False, allowed_origins={"http://app.local"})
        threading.Thread(target=self.server.serve_forever, daemon=True).start()
        self.base = f"http://127.0.0.1:{self.server.server_port}"

    def token(self) -> str:
        req = urllib.request.Request(self.base + "/api/ui-token", headers={"Origin": "http://app.local", "Sec-Fetch-Site": "same-origin"})
        return json.load(urllib.request.urlopen(req))["token"]


@pytest.fixture
def served(tmp_path: Path):
    s = Served(arm_w.make_world(tmp_path, 20261209))
    yield s
    s.server.shutdown()


def pin_in(s: Served, conv: str, text: str) -> str:
    return PinStore(s.world.dirs, lambda c: None).add(conv, {"text": text, "kind": "hand", "from": "you"})["pin"]["id"]


def press(s: Served, conv: str, pid: str, to: str, token: bool = True) -> dict:
    headers = {"content-type": "application/json", "x-margin-ui": s.token() if token else "wrong"}
    with urllib.request.urlopen(urllib.request.Request(s.base + "/api/pins/keep", data=json.dumps({"conv": conv, "id": pid, "to": to}).encode(), headers=headers)) as r:
        return json.load(r)


def test_keep_for_this_project_appends_once_and_copies_the_old_notes_to_history(served: Served):
    w, conv = served.world, served.world.chats["alpha"]
    pid = pin_in(served, conv, "Deploy on Fridays only.")
    notes = w.dirs.workspace("alpha") / "notes.md"
    old = notes.read_text()
    done = press(served, conv, pid, "project")
    assert done["outcome"] == "kept" and done["to"] == "project"
    text = notes.read_text()
    assert text.startswith(old.rstrip("\n")) and f"- Deploy on Fridays only. <!-- pin {conv}/{pid} -->" in text and pins_keep.HEADING in text
    assert [p.read_text() for p in (w.dirs.workspace("alpha") / "history").glob("notes-*.md")] == [old]
    assert press(served, conv, pid, "project")["outcome"] == "already" and notes.read_text() == text  # twice adds nothing
    assert "Deploy on Fridays only." not in (w.dirs.workspace("beta") / "notes.md").read_text()  # only this chat's project
    assert served.get(f"/api/pins?conv={conv}")["ladder"] == {"project": True, "kept": {pid: ["project"]}}


def test_keep_for_all_chats_goes_to_me_and_only_on_a_press(served: Served):
    w, conv = served.world, served.world.chats["alpha"]
    pid = pin_in(served, conv, "I prefer short answers.")
    me = w.dirs.me_file("notes.md")
    assert not me.exists() or "short answers" not in me.read_text()  # a pin alone moves nothing up
    assert press(served, conv, pid, "me")["outcome"] == "kept"
    assert "- I prefer short answers." in me.read_text()
    assert served.get(f"/api/pins?conv={conv}")["ladder"]["kept"] == {pid: ["me"]}
    other = w.chats["beta"]
    assert served.get(f"/api/pins?conv={other}")["ladder"]["kept"] == {}  # another chat's pin ids are its own


def test_a_chat_that_is_not_in_a_project_cannot_keep_for_a_project(served: Served):
    pid = pin_in(served, "solo-chat", "Some fact about the work.")
    with pytest.raises(urllib.error.HTTPError) as error:
        press(served, "solo-chat", pid, "project")
    assert error.value.code == 400
    assert served.get("/api/pins?conv=solo-chat")["ladder"]["project"] is False
    assert press(served, "solo-chat", pid, "me")["outcome"] == "kept"  # a chat of no project can still keep for all chats


def test_the_press_needs_the_page_token_and_a_real_active_pin_and_a_known_place(served: Served):
    conv = served.world.chats["alpha"]
    pid = pin_in(served, conv, "A fact.")
    for call, code in ((lambda: press(served, conv, pid, "project", token=False), 403), (lambda: press(served, conv, "p999", "project"), 404), (lambda: press(served, conv, pid, "workspace"), 400)):
        with pytest.raises(urllib.error.HTTPError) as error:
            call()
        assert error.value.code == code
    assert "A fact." not in (served.world.dirs.workspace("alpha") / "notes.md").read_text()


def test_a_removed_pin_cannot_be_kept(served: Served):
    conv = served.world.chats["alpha"]
    store = PinStore(served.world.dirs, lambda c: None)
    pid = store.add(conv, {"text": "Gone soon.", "kind": "hand", "from": "you"})["pin"]["id"]
    store.remove(conv, pid)
    with pytest.raises(NoSuchPin):
        pins_keep.keep(served.world.dirs, store, conv, pid, "project")


def test_a_linked_notes_file_and_an_oversized_note_are_refused(served: Served, tmp_path: Path):
    w, conv = served.world, served.world.chats["beta"]
    store = PinStore(w.dirs, lambda c: None)
    pid = store.add(conv, {"text": "A fact.", "kind": "hand", "from": "you"})["pin"]["id"]
    notes = w.dirs.workspace("beta") / "notes.md"
    target = tmp_path / "outside.md"
    target.write_text("outside")
    notes.unlink()
    notes.symlink_to(target)
    with pytest.raises(PinsFull):
        pins_keep.keep(w.dirs, store, conv, pid, "project")
    assert target.read_text() == "outside"
    notes.unlink()
    notes.write_text("x" * 20_000)
    with pytest.raises(PinsFull):
        pins_keep.keep(w.dirs, store, conv, pid, "project")
    assert notes.read_text() == "x" * 20_000


def test_the_kept_line_reaches_the_next_prompt_of_that_project_only(served: Served):
    w = served.world
    pid = pin_in(served, w.chats["alpha"], "ALPHA-KEPT-FACT")
    press(served, w.chats["alpha"], pid, "project")
    assert "ALPHA-KEPT-FACT" in served.request_for(w.chats["alpha"])
    assert "ALPHA-KEPT-FACT" not in served.request_for(w.chats["beta"])


def test_a_keep_is_logged_and_a_pin_quoting_a_marker_cannot_pass_as_kept(served: Served, tmp_path: Path):
    from chatstore import sourcelog
    w, conv = served.world, served.world.chats["alpha"]
    sourcelog.configure(tmp_path / "logs")
    try:
        pid = pin_in(served, conv, "see <!-- pin c-1/p9 --> here")
        assert press(served, conv, pid, "project")["outcome"] == "kept"
        assert "pin.keep" in (tmp_path / "logs" / "pins.log").read_text()
    finally:
        sourcelog.configure(None)
    assert "<!-- pin c-1/p9 -->" not in (w.dirs.workspace("alpha") / "notes.md").read_text()
