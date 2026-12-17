"""The hidden browser's address rule for "This is my own Mac" (board C-422 Slice 3, docs/plans/local-access.md D3 to D7). Runs INSIDE the browser container, beside headless_daemon.py.

The same rule as the visible browser (desktop/browser/local-access.js), with the proxy (store/src/chatstore/egress_proxy.py, its own container) as the second line:

- An address is local by how it is WRITTEN (egress_local.classify), never by what a name resolves to.
- Only an address the model OPENS counts (`open`, `goto`). A page that was opened on a local address may reach other local addresses (a dev app on :3000 calling :8000, its
  links and redirects). A public page never does: not by fetch, image, link or redirect (it has no secret, see below). A frame whose OWN address is public (an iframe inside a
  local page) gets no local fetch, image or form either, and in a local tab a frame at a public address is not loaded at all (Playwright never shows a redirect hop to this guard, and
  the local tab's proxy credentials carry the secret, so public code must not run there; the proxy also refuses a redirect between a local and a public address, see
  egress_proxy.py, and the daemon closes a local tab whose frame lands on a public address anyway). Public SUBRESOURCES (images, scripts, CSS, fonts) still load. A WebSocket opened by a
  Worker has no page behind it that this guard can see: inside a local tab it is not closed.
  Service workers are blocked outright in these contexts.
- Scheduled jobs' contexts get none of it: every non-public address is refused there (D7). Their proxy credentials carry no secret either.
- The proxy secret never reaches a public page. The chat's MAIN context (where public pages live) sends no secret, so nothing a public page does (a redirect, a Worker's WebSocket,
  a preconnect: none of which `context.route` sees) can use it. Only a tab the model opens on a LOCAL address gets a context of its own that carries the secret ("local tab").
  Inside a local tab every request is judged here; a top-level move to a public address is refused, and a redirect that lands there anyway closes the tab at once
  (the daemon watches `framenavigated`).
- Never opened, whatever the switch: Margin's own ports, cloud metadata and link-local, 100.64/10, 0.0.0.0 and ::, reserved and multicast, and every scheme but http, https
  and about:blank (a page's own data: and blob: subresources are the page's).

The switch and the ports are read from the mirror folder (LOCAL_DIR, mounted read-only) and re-read when the files change. Without LOCAL_DIR the daemon installs no guard and
the proxy alone decides (the strict, public-only behaviour the browser always had).
"""

from __future__ import annotations

import os
import sys
import time
import weakref
from collections.abc import Awaitable, Callable
from typing import Protocol
from urllib.parse import urlsplit

for _dir in (os.environ.get("EGRESS_DIR"), "/opt/egress", os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "store", "src", "chatstore")):  # (the last: a checkout, for the tests)
    if _dir and os.path.isdir(_dir) and _dir not in sys.path:
        sys.path.insert(0, _dir)
import egress_local as rules  # the file the store mounts beside this one: egress_local.py



class _Frame(Protocol):
    @property
    def parent_frame(self) -> _Frame | None: ...
    @property
    def page(self) -> object: ...
    @property
    def url(self) -> str: ...


class _Request(Protocol):
    @property
    def url(self) -> str: ...
    @property
    def frame(self) -> _Frame: ...
    def is_navigation_request(self) -> bool: ...


class _Route(Protocol):
    async def continue_(self) -> None: ...
    async def abort(self, error_code: str) -> None: ...


class _Socket(Protocol):
    async def close(self, *, code: int, reason: str) -> None: ...


class _Context(Protocol):
    async def route(self, url: str, handler: Callable[[_Route, _Request], Awaitable[None]]) -> None: ...
    async def route_web_socket(self, url: Callable[[str], bool], handler: Callable[[_Socket], Awaitable[None]]) -> None: ...


GRANT_SECONDS = 30
FIXED_PORTS = (8123, 8124, 6026, 8888)  # the app, the store, the trace viewer, SearXNG: refused even when no mirror can be read
WEB = ("http", "https")


def _text(kind: str, url: str) -> str:
    return {
        "bad": f"blocked: {url} is not a web address (only http and https open here)",
        "never": f"blocked: {url} is an address that never opens here (cloud metadata, link-local, shared network ranges, reserved), whatever the settings say.",
        "off": f"blocked: {url} is a local address, and local addresses are off. The person can turn them on in Settings > Tools > This is my own Mac.",
        "job": f"blocked: {url} is a local address, and scheduled runs never open local addresses.",
        "own": f"blocked: {url} is one of Margin's own ports: it never opens, whatever the settings say.",
        "page": f"blocked: {url} is a local address, and a web page cannot open one on its own.",
    }[kind]


class LocalGuard:
    def __init__(self, folder: str) -> None:
        self.state = rules.LocalState(folder)
        self.pages: weakref.WeakKeyDictionary[object, dict[str, object]] = weakref.WeakKeyDictionary()  # page -> { "local_nav": bool, "grant": (url, until) | None } (gone with the page: an id() could be handed to a new page)

    # -- the verdict on an address ---------------------------------------------------------------------------------------------------------------------------
    @staticmethod
    def _parts(url: str):
        try:
            u = urlsplit(url)
            host = u.hostname or ""
            port = u.port or (443 if u.scheme == "https" else 80)
        except ValueError:
            return None
        return u, host, port

    def _local_refusal(self, url: str, host: str, port: int, job: bool) -> str | None:
        """Why a LOCAL host is refused for this client, or None."""
        if job:
            return _text("job", url)
        if not self.state.browser_local():
            return _text("off", url)
        if port in {*FIXED_PORTS, *self.state.ports()}:
            return _text("own", url)
        return None

    def refusal(self, url: str, job: bool = False) -> str | None:
        """The refusal text for the model's `open` or `goto` of `url`, or None. (The proxy re-checks everything, and resolves .local names.)"""
        if url == "about:blank":
            return None
        parts = self._parts(url)
        if parts is None or parts[0].scheme not in WEB:
            return _text("bad", url)
        _, host, port = parts
        kind = rules.classify(host)
        if kind == rules.NEVER:
            return _text("never", url)
        if kind == rules.PUBLIC:
            return None
        return self._local_refusal(url, host, port, job)

    @staticmethod
    def _same(url: str) -> tuple[str, str, int, str, str] | None:
        """What identifies an address for a grant: the browser rewrites `http://127.1:3000/x#y` to `http://127.0.0.1:3000/x`, so both sides are read the same way."""
        try:
            u = urlsplit(url)
            return (u.scheme, rules.canonical(u.hostname or ""), u.port or (443 if u.scheme == "https" else 80), u.path or "/", u.query)
        except ValueError:
            return None

    # -- per page ----------------------------------------------------------------------------------------------------------------------------------------------
    def _of(self, page: object) -> dict[str, object]:
        return self.pages.setdefault(page, {"local_nav": False, "grant": None})

    def grant(self, page: object, url: str) -> None:
        """The next main-frame request of `page` for exactly `url` is the one the model asked for."""
        if url != "about:blank" and (parts := self._parts(url)) is not None and rules.classify(parts[1]) != rules.PUBLIC:
            self._of(page)["grant"] = (self._same(url), time.monotonic() + GRANT_SECONDS)

    def forget(self, page: object) -> None:
        self.pages.pop(page, None)

    def _public_frame(self, frames: tuple[str, ...]) -> bool:
        """Is any frame in the chain (the requesting frame first, then each ancestor below the top one) a public address? A frame with no address of its own (about:blank, srcdoc,
        data:, empty) takes its parent's, so a blank child of a public frame is public; a `blob:http://host/...` frame is judged by the host it was made by."""
        for url in frames:
            inner = url[5:] if url.startswith("blob:") else url
            parts = self._parts(inner) if inner else None
            if parts is not None and parts[0].scheme in WEB and rules.classify(parts[1]) == rules.PUBLIC:
                return True
        return False

    def is_public(self, url: str) -> bool:
        """Is `url` (a `blob:` one by the host that made it) written as a public web address?"""
        inner = url[5:] if url.startswith("blob:") else url
        parts = self._parts(inner) if inner else None
        return parts is not None and parts[0].scheme in WEB and rules.classify(parts[1]) == rules.PUBLIC

    def is_local(self, url: str) -> bool:
        """Is `url` written as a local address (the kind that needs a local tab)?"""
        parts = self._parts(url)
        return parts is not None and parts[0].scheme in WEB and rules.classify(parts[1]) in (rules.LOCAL, rules.LOCAL_NAME)

    def allows(self, page: object, url: str, top: bool, job: bool, local_tab: bool = False, frames: tuple[str, ...] = (), navigation: bool = False) -> bool:
        """The verdict for one request of `page` (a subresource or a navigation). True lets it go on to the proxy. `job`: a context that gets nothing local (the main and a run's contexts).
        `local_tab`: the page's own context carries the secret, so a top-level move to a public address is refused here."""
        parts = self._parts(url)
        if parts is None:
            return False
        u, host, port = parts
        if u.scheme not in WEB:
            return u.scheme in ("data", "blob", "about") and not top  # a page's own inline resources; never a top-level one
        kind = rules.classify(host)
        mine = self._of(page)
        if kind == rules.PUBLIC:
            return not ((top or (navigation and not self.state.third_party_frames())) and local_tab)  # a local tab never moves on to a public page, and never LOADS a public frame (its context carries the secret): no public code runs where the secret is
        if kind == rules.NEVER or self._local_refusal(url, host, port, job):
            return False
        if not top and not self.state.third_party_frames() and self._public_frame(frames):
            return False  # a frame that is public, or sits below a public one (an iframe inside a local page, and what it makes), gets no local request of its own
        grant = mine["grant"]
        if top and isinstance(grant, tuple) and grant[0] == self._same(url) and grant[0] is not None and grant[1] > time.monotonic():
            mine["grant"] = None
            mine["local_nav"] = True
            return True
        return mine["local_nav"] is True

    def websocket_blocked(self, url: str) -> bool:
        """A WebSocket to anything that is not public is refused outright: it cannot be tied to a page, and a public page must never reach a local address."""
        parts = self._parts(url)
        return parts is None or rules.classify(parts[1]) != rules.PUBLIC

    # -- Playwright ----------------------------------------------------------------------------------------------------------------------------------------------
    async def install(self, context: _Context, job: bool, local_tab: bool = False) -> None:
        """Guard every request of every page of `context` (and refuse its non-public WebSockets). `job`: nothing local at all; `local_tab`: the model's local page."""

        async def route(route: _Route, request: _Request) -> None:
            try:
                frame = request.frame  # Playwright raises for the first navigation request of a pop-up ("Frame for this navigation request is not available")
                top = request.is_navigation_request() and frame.parent_frame is None
                page = frame.page
                frames: list[str] = []  # the requesting frame and every ancestor below the top one, innermost first
                walk = frame
                while walk.parent_frame is not None:
                    frames.append(walk.url)
                    walk = walk.parent_frame
            except Exception:  # noqa: BLE001
                await route.abort("blockedbyclient")  # left unanswered, the request would leave its error for the NEXT call of the daemon
                return
            navigation = request.is_navigation_request()
            if not self.allows(page, request.url, top, job, local_tab, tuple(frames), navigation):
                await route.abort("blockedbyclient")
            else:
                await route.continue_()

        async def socket(ws: _Socket) -> None:
            await ws.close(code=1008, reason="blocked")

        await context.route("**/*", route)
        await context.route_web_socket(self.websocket_blocked, socket)
