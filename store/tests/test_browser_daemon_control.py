"""The headless browser's part of C-389 (browser/headless_daemon.py): key combinations, scroll options, wait, find, hover, click variants, go, forward, reload and dialogs.

A fake page stands in for Playwright (no Chromium, no network): what is checked is which calls the daemon makes and what it answers.
"""

import asyncio
import importlib.util
import json
from pathlib import Path

import pytest

DAEMON = Path(__file__).resolve().parents[2] / "browser" / "headless_daemon.py"
spec = importlib.util.spec_from_file_location("headless_daemon", DAEMON)
daemon = importlib.util.module_from_spec(spec)
spec.loader.exec_module(daemon)


class Mouse:
    def __init__(self, log):
        self.log = log

    async def click(self, x, y, button="left"):
        self.log.append(("click", x, y, button))

    async def dblclick(self, x, y):
        self.log.append(("dblclick", x, y))

    async def move(self, x, y):
        self.log.append(("move", x, y))


class Keyboard:
    def __init__(self, log):
        self.log = log

    async def press(self, key):
        self.log.append(("press", key))


class FakePage:
    url = "https://a.test/"

    def __init__(self):
        self.log = []
        self.mouse = Mouse(self.log)
        self.keyboard = Keyboard(self.log)
        self.answers = {}

    async def title(self):
        return "A"

    async def wait_for_load_state(self, *_a, **_k):
        return None

    async def go_forward(self, **_k):
        self.log.append(("forward",))

    async def reload(self, **_k):
        self.log.append(("reload",))

    async def goto(self, url, **_k):
        self.log.append(("goto", url))
        self.url = url
        return type("R", (), {"status": 200})()


def make_tabs(page):
    tabs = daemon.Tabs.__new__(daemon.Tabs)
    tabs.pages = {1: page}
    tabs.owner = {1: None}
    tabs.dialogs = {1: []}
    tabs.accept = {}
    tabs.walls = daemon.WallProbe(str(DAEMON.parent / "login_wall.js"))
    scripts = []

    async def run_script(_page, action, arg=None):
        scripts.append((action, arg))
        return page.answers.get(action, None)

    tabs.run_script = run_script
    return tabs, scripts


def call(tabs, request):
    return asyncio.run(tabs.handle({"tab": 1, **request}))


KEYS = json.loads((Path(__file__).resolve().parents[2] / "desktop" / "test" / "key-combos.json").read_text())


@pytest.mark.parametrize("combo", KEYS["refused"])
def test_a_combination_that_is_not_allowed_is_refused_and_never_pressed(combo):
    page = FakePage()
    tabs, _ = make_tabs(page)
    reply = call(tabs, {"action": "press", "key": combo})
    assert reply["ok"] is False and ("refused" in reply["error"] or "unknown key" in reply["error"]), combo
    assert not any(entry[0] == "press" for entry in page.log)


@pytest.mark.parametrize("combo", KEYS["allowed"])
def test_an_allowed_key_or_combination_is_pressed(combo):
    page = FakePage()
    tabs, _ = make_tabs(page)
    assert call(tabs, {"action": "press", "key": combo})["ok"] is True, combo
    assert ("press", combo) in page.log


def test_a_refusal_says_what_is_allowed():
    assert "Allowed: " in daemon.refused_key("Meta+Shift+T")
    assert daemon.refused_key("Hyper+A") is not None


def test_click_variants_and_a_point():
    page = FakePage()
    page.answers["rect"] = {"x": 10, "y": 20}
    page.answers["hovered"] = True
    tabs, _ = make_tabs(page)
    call(tabs, {"action": "click", "ref": 3})
    call(tabs, {"action": "click", "ref": 3, "double": True})
    call(tabs, {"action": "click", "ref": 3, "button": "right"})
    call(tabs, {"action": "click", "x": 5, "y": 6})
    call(tabs, {"action": "click", "x": -4, "y": 99999})
    call(tabs, {"action": "hover", "ref": 3})
    assert page.log == [("click", 10, 20, "left"), ("dblclick", 10, 20), ("click", 10, 20, "right"), ("click", 5.0, 6.0, "left"), ("click", 0.0, 10000.0, "left"), ("move", 10, 20)]


def test_a_ref_that_is_gone_is_said_not_clicked():
    page = FakePage()
    tabs, _ = make_tabs(page)
    page.answers["rect"] = None
    assert call(tabs, {"action": "hover", "ref": 9})["ok"] is False
    assert not page.log


def test_scroll_gives_the_position_and_caps_the_amount():
    page = FakePage()
    page.answers["scroll"] = {"y": 300, "page": 5000, "view": 800}
    tabs, scripts = make_tabs(page)
    assert call(tabs, {"action": "scroll", "amount": 300})["scroll"]["y"] == 300
    call(tabs, {"action": "scroll", "direction": "up", "amount": 1e9})
    call(tabs, {"action": "scroll", "to": "bottom"})
    call(tabs, {"action": "scroll", "to": "sideways"})
    assert scripts == [("scroll", {"amount": 300.0, "to": None}), ("scroll", {"amount": -20000, "to": None}), ("scroll", {"amount": 700.0, "to": "bottom"}), ("scroll", {"amount": 700.0, "to": None})]


def test_scroll_to_an_element_looks_it_up_then_reads_where_the_page_is():
    page = FakePage()
    page.answers.update(rect={"x": 1, "y": 1}, position={"y": 40, "page": 900, "view": 800})
    tabs, scripts = make_tabs(page)
    assert call(tabs, {"action": "scroll", "ref": 4})["scroll"]["y"] == 40
    assert [s[0] for s in scripts] == ["rect", "position"]


def test_go_forward_and_reload():
    page = FakePage()
    tabs, _ = make_tabs(page)
    assert call(tabs, {"action": "goto", "url": "https://b.test/x"})["url"] == "https://b.test/x"
    assert call(tabs, {"action": "forward"})["ok"] is True and call(tabs, {"action": "reload"})["ok"] is True
    assert [e[0] for e in page.log] == ["goto", "forward", "reload"]


def test_find_needs_words_and_gives_the_pages_matches():
    page = FakePage()
    page.answers["find"] = {"count": 1, "items": ["[7] p \"needle\""]}
    tabs, scripts = make_tabs(page)
    assert call(tabs, {"action": "find", "text": "  "})["ok"] is False
    assert call(tabs, {"action": "find", "text": "needle"})["items"] == ["[7] p \"needle\""]
    assert scripts == [("find", "needle")]


def test_wait_stops_when_found_and_gives_up_at_the_time_limit(monkeypatch):
    page = FakePage()
    tabs, scripts = make_tabs(page)
    page.answers["check"] = True
    assert call(tabs, {"action": "wait", "for": "text", "text": "Done"}) == {"ok": True, "found": True, "for": "text"}
    page.answers["check"] = False
    reply = call(tabs, {"action": "wait", "for": "load", "ms": 100})
    assert reply == {"ok": True, "found": False, "for": "load"}
    assert call(tabs, {"action": "wait", "for": "text"})["ok"] is False
    assert call(tabs, {"action": "wait", "for": "ref"})["ok"] is False
    assert daemon.MAX_WAIT_S == 15


def test_a_dialog_the_page_opens_is_told_and_answered():
    page = FakePage()
    tabs, _ = make_tabs(page)
    answered = []

    class Dialog:
        type = "confirm"
        message = "Delete?"

        async def accept(self):
            answered.append("accept")

        async def dismiss(self):
            answered.append("dismiss")

    handlers = {}
    page.on = lambda event, fn: handlers.setdefault(event, fn)
    tabs.watch(1, page)

    async def click_that_opens_a_dialog(_page, action, arg=None):
        await handlers["dialog"](Dialog())
        return {"x": 1, "y": 1}

    tabs.run_script = click_that_opens_a_dialog
    reply = call(tabs, {"action": "click", "ref": 1})
    assert reply["dialogs"] == [{"type": "confirm", "message": "Delete?"}] and answered == ["dismiss"]
    reply = call(tabs, {"action": "click", "ref": 1, "dialog": "accept"})
    assert answered == ["dismiss", "accept"] and reply["dialogs"][0]["message"] == "Delete?"
    assert tabs.dialogs[1] == []


def test_a_hover_that_the_page_did_not_see_says_so_instead_of_pretending():
    page = FakePage()
    page.answers.update(rect={"x": 10, "y": 20}, hovered=False)
    tabs, _ = make_tabs(page)
    reply = call(tabs, {"action": "hover", "ref": 3})
    assert reply["ok"] is False and "did not end up over" in reply["error"]
