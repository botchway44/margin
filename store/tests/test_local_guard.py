"""C-422 Slice 3: the hidden browser's address rule (browser/local_guard.py), with fake pages and requests (no Chromium) and the real mirror files."""

from __future__ import annotations

import asyncio
import importlib.util
import json
import os
import sys
from pathlib import Path

import pytest

ROOT = Path(__file__).resolve().parents[2]
os.environ["EGRESS_DIR"] = str(ROOT / "store" / "src" / "chatstore")
spec = importlib.util.spec_from_file_location("local_guard", ROOT / "browser" / "local_guard.py")
assert spec is not None and spec.loader is not None
guard_module = importlib.util.module_from_spec(spec)
sys.modules["local_guard"] = guard_module
spec.loader.exec_module(guard_module)
LocalGuard = guard_module.LocalGuard
TABLE = json.loads((Path(__file__).parent / "fixtures" / "local-addresses.json").read_text())["cases"]


class Page:
    pass


class Frame:
    def __init__(self, page: Page, top: bool = True, url: str = "") -> None:
        self.page, self.url = page, url
        self.parent_frame: Frame | None = None if top else Frame(page, True, "http://localhost:3000/")  # (the top frame of a local tab)


class Request:
    def __init__(self, url: str, page: Page, navigation: bool = False, top: bool = True, frame_url: str = "", broken: bool = False) -> None:
        self.url, self._frame, self._nav = url, Frame(page, top, frame_url), navigation
        self._broken = broken

    @property
    def frame(self) -> Frame:
        if self._broken:
            raise RuntimeError("Frame for this navigation request is not available")  # what Playwright does for a pop-up's first navigation request
        return self._frame

    def is_navigation_request(self) -> bool:
        return self._nav


class Route:
    def __init__(self) -> None:
        self.done = ""

    async def continue_(self) -> None:
        self.done = "continue"

    async def abort(self, error_code: str) -> None:
        self.done = f"abort:{error_code}"


class Context:
    def __init__(self) -> None:
        self.handler = None
        self.ws_when = None
        self.ws_handler = None

    async def route(self, url: str, handler) -> None:
        self.handler = handler

    async def route_web_socket(self, url, handler) -> None:
        self.ws_when, self.ws_handler = url, handler


class Socket:
    def __init__(self) -> None:
        self.closed = None

    async def close(self, *, code: int, reason: str) -> None:
        self.closed = (code, reason)


def mirror(folder: Path, on: bool = True, ports: tuple[int, ...] = (8123, 8124, 6026), third_party: bool | str = False) -> None:
    folder.mkdir(parents=True, exist_ok=True)
    (folder / "state.json").write_text(json.dumps({"switches": {"browser_local": on, "third_party_frames": third_party}, "ports": list(ports)}))
    os.utime(folder / "state.json", ns=(1, 1_000_000_000 + len(list(folder.iterdir())) + int(on) * 7 + sum(ports) + (13 if third_party is True else 29 if third_party else 0)))


@pytest.fixture
def guard(tmp_path: Path) -> LocalGuard:
    mirror(tmp_path)
    return LocalGuard(str(tmp_path))


@pytest.mark.parametrize("case", [c for c in TABLE if c["url"]], ids=lambda c: c["url"])
def test_the_shared_table_through_refusal(guard: LocalGuard, case: dict[str, str]) -> None:
    """A model's open of each table address: never refuses are refused with the never text; local ones open (switch on); public ones are left to the proxy."""
    refusal = guard.refusal(case["url"])
    if case["class"] == "never":
        assert refusal and "never opens here" in refusal
    elif case["class"] == "public":
        assert refusal is None
    elif case["class"] == "local":
        assert refusal is None or "own ports" in refusal  # (the table's ports are not Margin's)
    else:
        assert refusal is None  # a .local name: the proxy resolves it


def test_switch_off_a_job_and_the_schemes(tmp_path: Path) -> None:
    mirror(tmp_path, on=False)
    off = LocalGuard(str(tmp_path))
    assert "local addresses are off" in (off.refusal("http://localhost:3000/") or "")
    assert "Settings > Tools > This is my own Mac" in (off.refusal("http://10.0.0.5/") or "")
    on_dir = tmp_path / "on"
    mirror(on_dir)
    on = LocalGuard(str(on_dir))
    assert on.refusal("http://localhost:3000/") is None
    assert "never open local addresses" in (on.refusal("http://localhost:3000/", job=True) or ""), "a job gets none even with the switch on"
    for url in ("file:///etc/passwd", "chrome://version", "javascript:alert(1)", "view-source:http://localhost/", "data:text/html,x", "ws://localhost/"):
        assert "not a web address" in (on.refusal(url) or ""), url
    assert on.refusal("about:blank") is None


def test_margin_ports_never_open_even_when_no_mirror_lists_them(tmp_path: Path) -> None:
    mirror(tmp_path, ports=())
    guard = LocalGuard(str(tmp_path))
    for host in ("localhost", "127.0.0.1", "[::1]", "192.168.1.20"):
        for port in (8123, 8124, 6026):
            assert "own ports" in (guard.refusal(f"http://{host}:{port}/") or ""), (host, port)
    (tmp_path / "desktop-ports.json").write_text(json.dumps({"proxy": 51111}))
    assert "own ports" in (guard.refusal("http://localhost:51111/") or "")


def test_a_public_page_never_reaches_local_and_a_local_page_may(guard: LocalGuard) -> None:
    page = Page()
    assert guard.allows(page, "http://example.com/", True, False) is True  # the public page loads
    for url in ("http://localhost:3000/x", "http://127.0.0.1:3000/", "http://10.0.0.5/", "http://[::1]:3000/"):
        assert guard.allows(page, url, False, False) is False, url
        assert guard.allows(page, url, True, False) is False, "a navigation or redirect the page started"
    guard.grant(page, "http://localhost:3000/")
    assert guard.allows(page, "http://localhost:3000/other", True, False) is False, "exactly the approved address"
    assert guard.allows(page, "http://localhost:3000/", True, False) is True
    assert guard.allows(page, "http://localhost:8000/api", False, False) is True, "the dev app calls its API"
    assert guard.allows(page, "http://localhost:3000/next", True, False) is True, "a link or redirect inside the local page"
    assert guard.allows(page, "http://localhost:8124/api/chats", False, False) is False, "never Margin's port"
    assert guard.allows(page, "http://169.254.169.254/", False, False) is False
    assert guard.allows(page, "http://example.com/", True, False, local_tab=True) is False, "a local tab (its context carries the secret) never moves on to a public page"
    assert guard.allows(page, "http://example.com/img.png", False, False, local_tab=True) is True, "its public subresources are fine"
    assert guard.allows(Page(), "http://localhost:3000/x", False, False) is False, "another page is not this one"
    assert guard.allows(Page(), "http://localhost:3000/", True, True) is False, "the main context (job=True semantics) reaches nothing local, grant or not"


def test_a_job_context_gets_nothing_local_and_an_unknown_scheme_never_loads(guard: LocalGuard) -> None:
    page = Page()
    guard.grant(page, "http://localhost:3000/")
    assert guard.allows(page, "http://localhost:3000/", True, True) is False
    assert guard.allows(page, "file:///etc/passwd", True, False) is False
    assert guard.allows(page, "file:///etc/passwd", False, False) is False
    assert guard.allows(page, "data:image/png;base64,AAAA", False, False) is True
    assert guard.allows(page, "data:text/html,x", True, False) is False


def test_the_switch_is_read_live(tmp_path: Path) -> None:
    mirror(tmp_path)
    guard = LocalGuard(str(tmp_path))
    page = Page()
    guard.grant(page, "http://localhost:3000/")
    assert guard.allows(page, "http://localhost:3000/", True, False)
    mirror(tmp_path, on=False)
    assert guard.allows(page, "http://localhost:3000/x", False, False) is False
    mirror(tmp_path, on=True)
    assert guard.allows(page, "http://localhost:3000/x", False, False) is True
    (tmp_path / "state.json").write_text("{broken")
    os.utime(tmp_path / "state.json", ns=(1, 9_000_000_000))
    assert guard.allows(page, "http://localhost:3000/x", False, False) is False


def test_websockets_to_anything_not_public_are_closed(guard: LocalGuard) -> None:
    assert guard.websocket_blocked("ws://localhost:3000/hmr") and guard.websocket_blocked("wss://10.0.0.5/") and guard.websocket_blocked("ws://[::1]/")
    assert guard.websocket_blocked("wss://example.com/socket") is False


def test_install_routes_through_the_verdict(guard: LocalGuard) -> None:
    async def go() -> None:
        context = Context()
        await guard.install(context, False)
        page = Page()
        route = Route()
        await context.handler(route, Request("http://localhost:3000/", page, navigation=True))
        assert route.done == "abort:blockedbyclient"
        guard.grant(page, "http://localhost:3000/")
        route = Route()
        await context.handler(route, Request("http://localhost:3000/", page, navigation=True))
        assert route.done == "continue"
        route = Route()
        await context.handler(route, Request("http://localhost:9000/x", page, navigation=False))
        assert route.done == "continue"
        route = Route()
        await context.handler(route, Request("http://localhost:9000/frame", page, navigation=True, top=False))
        assert route.done == "continue", "a frame of a local page"
        assert context.ws_when("ws://localhost:3000/") is True
        socket = Socket()
        await context.ws_handler(socket)
        assert socket.closed == (1008, "blocked")

    asyncio.run(go())


def test_c_r1_a_popups_first_request_that_has_no_frame_is_aborted_not_left_unanswered(guard: LocalGuard) -> None:
    async def go() -> None:
        context = Context()
        await guard.install(context, True)
        route = Route()
        await context.handler(route, Request("http://11.200.200.10/redir", Page(), navigation=True, broken=True))
        assert route.done == "abort:blockedbyclient", "the handler must answer, or its error lands on the daemon's next call"

    asyncio.run(go())


def test_c_r2_a_frame_whose_own_address_is_public_gets_no_local_request_but_a_local_frame_does(guard: LocalGuard) -> None:
    page = Page()
    guard.grant(page, "http://localhost:3000/")
    assert guard.allows(page, "http://localhost:3000/", True, False, True, ())  # the local tab itself
    assert guard.allows(page, "http://localhost:8000/api", False, False, True, ("http://localhost:3000/",)) is True
    assert guard.allows(page, "http://localhost:8000/api", False, False, True, ("http://11.200.200.10/frame",)) is False, "an iframe at a public address inside the local page"
    assert guard.allows(page, "http://localhost:8000/api", False, False, True, ("about:srcdoc",)) is True, "an srcdoc frame of the LOCAL page is the page's own"
    assert guard.allows(page, "http://localhost:8000/api", False, False, True, ("about:blank",)) is True
    assert guard.allows(page, "http://localhost:8000/api", False, False, True, ("blob:http://localhost:3000/abc",)) is True
    assert guard.allows(page, "https://example.com/x", False, False, True, ("http://11.200.200.10/frame",)) is True, "its public requests are untouched"


def test_c_r2b_a_frame_below_a_public_frame_is_public_whatever_its_own_address_says(guard: LocalGuard) -> None:
    page = Page()
    guard.grant(page, "http://localhost:3000/")
    guard.allows(page, "http://localhost:3000/", True, False, True, ())
    public = "http://11.200.200.10/inner"
    for chain in (("about:blank", public), ("about:srcdoc", public), ("", public), ("data:text/html,x", public), ("blob:http://11.200.200.10/abc", public),
                  ("about:blank", "about:blank", public), ("blob:http://11.200.200.10/abc",), ("about:blank", "about:srcdoc", public)):
        assert guard.allows(page, "http://127.0.0.1:8000/secret", False, False, True, chain) is False, chain
    for chain in (("about:blank", "http://localhost:3000/"), ("about:blank", "about:blank"), ("blob:http://localhost:3000/x", "http://localhost:3000/"), ("about:srcdoc", "about:blank", "http://127.0.0.1:3000/")):
        assert guard.allows(page, "http://127.0.0.1:8000/api", False, False, True, chain) is True, chain


def test_install_passes_the_frames_own_address_to_the_verdict(guard: LocalGuard) -> None:
    async def go() -> None:
        context = Context()
        await guard.install(context, False, True)
        page = Page()
        guard.grant(page, "http://localhost:3000/")
        route = Route()
        await context.handler(route, Request("http://localhost:3000/", page, navigation=True, frame_url="http://localhost:3000/"))
        assert route.done == "continue"
        route = Route()
        await context.handler(route, Request("http://localhost:8000/x", page, navigation=False, top=False, frame_url="http://11.200.200.10/frame"))
        assert route.done == "abort:blockedbyclient"

    asyncio.run(go())


def test_c_r2c_a_local_tab_never_loads_a_public_frame_but_loads_public_subresources_and_local_frames(guard: LocalGuard) -> None:
    page = Page()
    guard.grant(page, "http://localhost:3000/")
    guard.allows(page, "http://localhost:3000/", True, False, True, ())
    assert guard.allows(page, "http://11.200.200.10/widget", False, False, True, ("about:blank",), navigation=True) is False, "a public iframe is not loaded"
    assert guard.allows(page, "http://11.200.200.10/widget", False, False, True, (), navigation=True) is False
    assert guard.allows(page, "http://11.200.200.10/lib.js", False, False, True, ()) is True, "a public script, image or font still loads"
    assert guard.allows(page, "http://localhost:3000/inner", False, False, True, ("about:blank",), navigation=True) is True, "a local frame loads"
    assert guard.allows(page, "http://11.200.200.10/x", False, False, False, (), navigation=True) is True, "a public tab (no secret) loads its public frames"


def test_third_party_frames_switch_both_ways_live(tmp_path: Path) -> None:
    page, public = Page(), "http://11.200.200.10/widget"
    mirror(tmp_path)
    guard = LocalGuard(str(tmp_path))
    guard.grant(page, "http://localhost:3000/")
    guard.allows(page, "http://localhost:3000/", True, False, True, ())
    for third in (False, "true", 1):  # off, and anything that is not exactly true
        mirror(tmp_path, third_party=third)
        assert guard.allows(page, public, False, False, True, ("about:blank",), navigation=True) is False, third
        assert guard.allows(page, "http://localhost:8000/x", False, False, True, (public,)) is False, third
    mirror(tmp_path, third_party=True)  # no restart
    assert guard.allows(page, public, False, False, True, ("about:blank",), navigation=True) is True, "ON: the public frame loads"
    assert guard.allows(page, "http://localhost:8000/x", False, False, True, (public,)) is True, "ON: and, honestly, it can reach local servers"
    # what stays closed with it ON
    assert guard.allows(page, "http://localhost:8124/api/chats", False, False, True, (public,)) is False, "Margin's own ports"
    assert guard.allows(page, "http://169.254.169.254/", False, False, True, (public,)) is False
    assert guard.allows(page, "http://localhost:8000/x", False, True, True, (public,)) is False, "a job's context"
    assert guard.allows(page, public, True, False, True, ()) is False, "a local tab still never MOVES to a public page"
    mirror(tmp_path, third_party=False)
    assert guard.allows(page, public, False, False, True, ("about:blank",), navigation=True) is False, "and off again, live"
