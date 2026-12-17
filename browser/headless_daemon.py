"""The headless browser. It runs INSIDE the browser container and is driven from outside with `docker exec`.

    python3 headless_daemon.py serve            keeps one Chromium open and answers on a unix socket
    python3 headless_daemon.py call '<json>'    sends one request to it and prints the answer

A request is {"action": ..., ...}; the answer is {"ok": true, ...} or {"ok": false, "error": "..."}.
Tabs are numbered 1, 2, 3 ... and live until closed. All traffic goes through the egress proxy
(PROXY_URL), which refuses private addresses unless "Let the browsers open local addresses" is on (local_guard.py; the proxy secret only ever reaches a tab the model opened on a local address), so this browser cannot reach the Mac or other containers otherwise.
"""

from __future__ import annotations

import asyncio
import base64
import json
import os
import socket
import sys
from typing import TYPE_CHECKING

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))  # wall_probe.py sits next to this file
from wall_probe import WallProbe

if TYPE_CHECKING:
    from local_guard import LocalGuard

SOCKET = "/tmp/agent-browser.sock"
PAGE_SCRIPT = "/opt/agent/page_script.js"
PROXY_URL = os.environ.get("PROXY_URL", "http://proxy:3128")
CHAT_SECRET = os.environ.get("PROXY_CHAT_SECRET", "")  # the browser's own proxy lets only a client that sends this reach local addresses (store/src/chatstore/browser_proxy.py)
NAV_TIMEOUT_MS = 30_000
ACTION_TIMEOUT_S = float(os.environ.get("ACTION_TIMEOUT_S", "60"))  # a page that hangs must not freeze the browser for good
MAX_SHOT_HEIGHT = 6000  # a full-page screenshot of a very tall page is cut here
MAX_EVAL_CHARS = 4000
MAX_PRIVATE = 8  # private contexts alive at once
MAX_LOCAL = 8  # local tabs (each has a context of its own) alive at once
MAX_WAIT_S = 15  # browser_wait never holds the browser longer than this
MODIFIERS = {"alt": "Alt", "cmd": "Meta", "command": "Meta", "control": "Control", "ctrl": "Control", "meta": "Meta", "option": "Alt", "shift": "Shift", "super": "Meta"}


ARROWS = {"arrowup", "arrowdown", "arrowleft", "arrowright"}
MOVES = ARROWS | {"home", "end"}
EDITS = {"backspace", "delete", "enter", "return"}
KEY_NAMES = {"arrowup", "arrowdown", "arrowleft", "arrowright", "escape", "esc", "return", "enter", "tab", "backspace", "delete", "space", "home", "end", "pageup", "pagedown"}  # the names the app browser knows (control.js KEYS); Playwright's own (Insert, KeyA, Digit1, Numpad5, lone Shift...) are not, so they are refused here too
ALLOWED = ("Shift with any key (not Delete), Control or Meta with A, Z, Y, Shift+Z, the arrows, Home, End, Backspace, Delete or Enter, "
           "Alt with the arrows")


def refused_key(name: str) -> str | None:
    """Why a key combination is refused, or None. An ALLOW-list, the same as the app browser's (desktop/browser/control.js): "Control+A" or "Shift+Tab" pass; anything that
    would be a command of a browser or a Mac (copy, paste, quit, close, new tab, reload, address bar...) is refused because it is not named here."""
    parts = ["+"] if name == "+" else [p.strip() for p in name.split("+")]
    last = parts.pop()
    mods = [MODIFIERS.get(p.lower()) for p in parts]
    if None in mods:
        return f'unknown key in "{name}"'
    key = last.lower()
    if not (len(last) == 1 or key in KEY_NAMES or (key[0:1] == "f" and key[1:].isdigit() and len(key) <= 3)):
        return f'unknown key "{last}"'
    if not mods:
        return None
    command = "Control" in mods or "Meta" in mods
    alt = "Alt" in mods
    shift = "Shift" in mods

    def no(why: str) -> str:
        return f"{name} is refused: {why}. Allowed: {ALLOWED}"

    if len(key) > 1 and key[0] == "f" and key[1:].isdigit():
        return no("a function key with a modifier is a command of the browser or the Mac")
    if "Control" in mods and "Meta" in mods:
        return no("Control and Meta together")
    if command and alt:
        return no("Alt with Control or Meta")
    if command:
        if shift:
            return None if key == "z" or key in MOVES else no("it would run a command of the browser or the Mac")
        if key in ("a", "z", "y") or key in MOVES or key in EDITS:
            return None
        return no("it would run a command of the browser or the Mac (copy, cut and paste would read or change the person's own clipboard)")
    if alt:
        return None if key in ARROWS or (shift and key in MOVES) else no("Alt works with the arrows only")
    return no("Shift+Delete cuts to the person's clipboard") if key == "delete" else None


class Tabs:
    guard: LocalGuard | None = None  # set in __init__ when LOCAL_DIR is; a class default so a Tabs made without __init__ (a test) has none

    def __init__(self) -> None:
        self.playwright = None
        self.browser = None
        self.context = None
        self.pages: dict[int, object] = {}
        self.owner: dict[int, str | None] = {}  # tab -> the private run that opened it (None: the chat's own)
        self.private: dict[str, object] = {}  # run id -> its own context: no shared cookies, logins or tabs
        self.next_id = 1
        self.dialogs: dict[int, list[dict]] = {}  # tab -> the pop-up dialogs it opened since the last answer
        self.accept: dict[int, bool] = {}  # tab -> answer dialogs with OK (default: dismiss)
        self.script = open(PAGE_SCRIPT, encoding="utf-8").read()
        self.walls = WallProbe()  # is a page a login wall? (wall_probe.py)
        self.local_ctx: dict[int, object] = {}  # tab -> the context of its own, for a tab the model opened on a local address (it alone carries the proxy secret)
        self.landed: set[int] = set()  # local tabs that were sent to a public address and closed
        self.guard = None
        if os.environ.get("LOCAL_DIR"):  # "This is my own Mac": the address rule (local_guard.py, which needs the egress_local.py the store mounts with the folder); none without the mirror folder
            from local_guard import LocalGuard

            self.guard = LocalGuard(os.environ["LOCAL_DIR"])

    async def start(self) -> None:
        from playwright.async_api import async_playwright

        self.playwright = await async_playwright().start()
        # the container is the sandbox, so Chromium's own sandbox (which needs privileges) is turned off
        # with the browser's own proxy each context names its own credentials (a chat's carry the secret, a job's do not): Chromium needs a placeholder proxy for that
        self.browser = await self.playwright.chromium.launch(args=["--no-sandbox", "--disable-dev-shm-usage"], proxy={"server": "http://per-context" if CHAT_SECRET else PROXY_URL})
        self.context = await self.make_context("main")

    async def make_context(self, kind: str):
        """A browser context. kind: "main" (the chat's public pages), "job" (one scheduled run) or "local" (one tab the model opened on a local address). ONLY a local tab's context
        sends the proxy secret, so nothing a public page does (a redirect, a Worker's WebSocket, a preconnect) can reach a local address. With a guard: service workers blocked,
        every request judged (local_guard.py)."""
        options: dict[str, object] = {"viewport": {"width": 1280, "height": 800}}
        if CHAT_SECRET:
            options["proxy"] = {"server": PROXY_URL, "username": "chat" if kind == "local" else "page", "password": CHAT_SECRET if kind == "local" else ""}
        if self.guard is not None:
            options["service_workers"] = "block"
        context = await self.browser.new_context(**options)
        if self.guard is not None:
            await self.guard.install(context, kind != "local", kind == "local")
        return context

    async def free_local(self, tab: object) -> None:
        """Close the context of a local tab (it has one of its own)."""
        context = self.local_ctx.pop(int(tab), None) if isinstance(tab, int) or str(tab).isdigit() else None
        if context is not None:
            try:
                await asyncio.wait_for(context.close(), 10)
            except Exception:  # noqa: BLE001
                pass

    def watch_landing(self, tab: int, page) -> None:
        """A local tab where ANY frame ends up on a public page (a redirect, which the request guard never sees) is closed at once: its context carries the proxy secret. Backstop to the redirect check in local_guard._navigate."""
        def moved(frame) -> None:
            main = frame == page.main_frame
            if (main and frame.url not in ("", "about:blank") and not self.guard.is_local(frame.url)) or (not main and not self.guard.state.third_party_frames() and self.guard.is_public(frame.url)):
                self.landed.add(tab)  # any frame that commits a public address, whatever got it there
                asyncio.ensure_future(self.drop(tab))

        page.on("framenavigated", moved)

    def page(self, tab: object):
        try:
            return self.pages[int(tab)]
        except (KeyError, TypeError, ValueError) as error:
            raise ValueError(f"there is no tab {tab}; open one with action open") from error

    def watch(self, tab: int, page) -> None:
        """Answers a page's dialogs (alert, confirm, prompt, leave-this-page) at once, so the page never hangs; what they said is told to the model."""
        self.dialogs[tab] = []

        async def on_dialog(dialog) -> None:
            self.dialogs[tab].append({"type": dialog.type, "message": dialog.message[:500]})
            if self.accept.get(tab):
                await dialog.accept()
            else:
                await dialog.dismiss()

        page.on("dialog", on_dialog)

    async def run_script(self, page, action: str, arg: object = None) -> object:
        raw = await page.evaluate(f"({self.script})({json.dumps(action)}, {json.dumps(arg)})")
        return json.loads(raw)

    async def settle(self, page) -> None:
        try:
            await page.wait_for_load_state("load", timeout=8000)
        except Exception:  # noqa: BLE001  a page that never finishes loading is still readable
            pass

    async def drop(self, tab: object) -> None:
        """Close a tab whose page hung, without waiting for it to be polite about it."""
        try:
            page = self.pages.pop(int(tab))
            self.owner.pop(int(tab), None)
            self.walls.forget(int(tab))
        except (KeyError, TypeError, ValueError):
            return
        try:
            await asyncio.wait_for(page.close(run_before_unload=False), 10)
        except Exception:  # noqa: BLE001  it is being thrown away anyway
            pass
        await self.free_local(tab)

    async def where(self, page) -> dict:
        """Where the tab is now. A click or a typed Enter may navigate, so wait for that to finish first."""
        for _ in range(3):
            await self.settle(page)
            try:
                return {"url": page.url, "title": await page.title()}
            except Exception:  # noqa: BLE001  "execution context was destroyed": the page changed under us, ask again
                await asyncio.sleep(0.5)
        return {"url": page.url}

    async def handle(self, request: dict) -> dict:
        action = request.get("action")
        run = request.get("private")
        if run is not None and not (isinstance(run, str) and 0 < len(run) <= 64):
            return {"ok": False, "error": "private must be a short text"}
        if action == "end":  # a scheduled run is over: throw away its context with everything in it
            context = self.private.pop(run, None) if run else None
            for tab in [t for t, o in self.owner.items() if o == run and run]:
                self.pages.pop(tab, None)
                self.owner.pop(tab, None)
            if context is not None:
                try:
                    await asyncio.wait_for(context.close(), 10)
                except Exception:  # noqa: BLE001
                    pass
            return {"ok": True}
        if action == "open":
            if run:
                if run not in self.private:
                    while len(self.private) >= MAX_PRIVATE:  # a run that crashed never said "end": drop the oldest
                        old, stale = next(iter(self.private.items()))
                        del self.private[old]
                        for tab in [t for t, o in self.owner.items() if o == old]:
                            self.pages.pop(tab, None)
                            self.owner.pop(tab, None)
                        try:
                            await asyncio.wait_for(stale.close(), 10)
                        except Exception:  # noqa: BLE001
                            pass
                    self.private[run] = await self.make_context("job")
                context = self.private[run]
            else:
                context = self.context
            refused = self.guard.refusal(str(request["url"]), job=bool(run)) if self.guard is not None else None
            if refused:
                return {"ok": False, "error": refused}
            local = self.guard is not None and not run and self.guard.is_local(str(request["url"]))
            if local:
                if len(self.local_ctx) >= MAX_LOCAL:
                    return {"ok": False, "error": f"{MAX_LOCAL} local pages are open already: close one first"}
                context = await self.make_context("local")
            page = await context.new_page()
            if self.guard is not None:
                self.guard.grant(page, str(request["url"]))
            tab = self.next_id
            self.next_id += 1
            self.watch(tab, page)
            self.pages[tab] = page
            self.owner[tab] = run
            if local:
                self.local_ctx[tab] = context
                self.watch_landing(tab, page)
            try:
                response = await page.goto(str(request["url"]), timeout=NAV_TIMEOUT_MS, wait_until="domcontentloaded")
            except Exception as error:  # noqa: BLE001
                if tab in self.landed:
                    self.landed.discard(tab)
                    return {"ok": False, "error": f"blocked: {request['url']} sent the page to a public address, so the tab was closed (a local page never moves on to a public one: open that address in a new tab)."}
                self.pages.pop(tab, None)
                self.owner.pop(tab, None)
                try:
                    await page.close()
                except Exception:  # noqa: BLE001
                    pass
                await self.free_local(tab)
                return {"ok": False, "error": f"could not open {request['url']}: {str(error).splitlines()[0][:200]}"}
            await self.settle(page)
            status = response.status if response else None
            self.walls.loaded(tab, str(request["url"]), status, page.url)
            return {"ok": True, "tab": tab, "url": page.url, "title": await page.title(), "status": status, **await self.walls.check(page, tab)}
        if action == "tabs":
            return {"ok": True, "tabs": [{"tab": t, "url": p.url, "title": await p.title()} for t, p in self.pages.items() if self.owner.get(t) == run]}
        try:
            if self.owner.get(int(request.get("tab"))) != run:  # the chat cannot touch a run's tabs, nor a run the chat's
                raise ValueError
        except (TypeError, ValueError):
            return {"ok": False, "error": f"there is no tab {request.get('tab')}; open one with action open"}
        tab = int(request.get("tab"))
        page = self.page(tab)
        self.accept[tab] = request.get("dialog") == "accept"
        self.dialogs[tab] = []
        reply = await self.on_tab(action, request, page)
        if self.dialogs.get(tab) and reply.get("ok"):
            reply = {**reply, "dialogs": self.dialogs[tab]}
        if tab in self.pages:
            self.dialogs[tab] = []
        else:
            self.dialogs.pop(tab, None)
            self.accept.pop(tab, None)
        return reply

    async def on_tab(self, action: object, request: dict, page) -> dict:
        if action == "snapshot":
            return {"ok": True, **await self.run_script(page, "snapshot"), **await self.walls.check(page, int(request["tab"]))}
        if action == "screenshot":
            if request.get("fullPage") is True:
                height = min(MAX_SHOT_HEIGHT, int(await page.evaluate("document.documentElement.scrollHeight")))
                png = await page.screenshot(full_page=True, clip={"x": 0, "y": 0, "width": 1280, "height": height}, type="png")
            else:
                png = await page.screenshot(type="png")
            return {"ok": True, "png": base64.b64encode(png).decode()}
        if action in ("click", "hover"):
            if action == "click" and request.get("ref") is None and request.get("x") is not None and request.get("y") is not None:
                where = {"x": min(max(float(request["x"]), 0), 10000), "y": min(max(float(request["y"]), 0), 10000)}  # a point on the screenshot
            else:
                where = await self.run_script(page, "rect", request.get("ref"))
            if where is None:
                return {"ok": False, "error": f"there is no element {request.get('ref')} on this page: take a new snapshot"}
            if action == "hover":
                await page.mouse.move(where["x"], where["y"])
                await asyncio.sleep(0.15)
                if not await self.run_script(page, "hovered", request.get("ref")):
                    return {"ok": False, "error": "The pointer did not end up over that element (the page did not see it: it may be covered by something else). Nothing happened. Take a new snapshot and try again."}
            elif request.get("double") is True:
                await page.mouse.dblclick(where["x"], where["y"])
            else:
                await page.mouse.click(where["x"], where["y"], button="right" if request.get("button") == "right" else "left")
            return {"ok": True, **await self.where(page)}
        if action == "type":
            if not await self.run_script(page, "focus", request.get("ref")):
                return {"ok": False, "error": f"there is no element {request.get('ref')} on this page: take a new snapshot"}
            await page.keyboard.press("ControlOrMeta+A")
            await page.keyboard.type(str(request.get("text", "")))
            if request.get("submit") is True:
                await page.keyboard.press("Enter")
            return {"ok": True, **await self.where(page)}
        if action == "select":
            where = page.locator(f'[data-agent-ref="{int(request["ref"])}"]')
            option = str(request["option"])
            try:
                await where.select_option(label=option, timeout=5000)
            except Exception:  # noqa: BLE001  the model may give the option's value instead of its label
                await where.select_option(value=option, timeout=5000)
            return {"ok": True}
        if action == "press":
            refused = refused_key(str(request["key"]))
            if refused:
                return {"ok": False, "error": refused}
            await page.keyboard.press(str(request["key"]))
            return {"ok": True, **await self.where(page)}
        if action == "click_at":  # the person clicked on the page's picture in the app's side panel
            x, y = float(request["x"]), float(request["y"])
            if not (0 <= x <= 4000 and 0 <= y <= 8000):
                return {"ok": False, "error": "that point is outside the page"}
            await page.mouse.click(x, y)
            return {"ok": True, **await self.where(page)}
        if action == "type_text":  # the person typed into the page through the side panel (whatever has focus)
            await page.keyboard.type(str(request.get("text", ""))[:2000])
            return {"ok": True}
        if action == "scroll":
            if request.get("ref") is not None:
                if await self.run_script(page, "rect", request.get("ref")) is None:
                    return {"ok": False, "error": f"there is no element {request.get('ref')} on this page: take a new snapshot"}
                return {"ok": True, "scroll": await self.run_script(page, "position")}
            amount = min(20000, abs(float(request.get("amount") or 700)))
            to = request.get("to") if request.get("to") in ("top", "bottom") else None
            return {"ok": True, "scroll": await self.run_script(page, "scroll", {"amount": -amount if request.get("direction") == "up" else amount, "to": to})}
        if action == "back":
            await page.go_back(timeout=NAV_TIMEOUT_MS)
            return {"ok": True, **await self.where(page)}
        if action == "forward":
            await page.go_forward(timeout=NAV_TIMEOUT_MS)
            return {"ok": True, **await self.where(page)}
        if action == "reload":
            await page.reload(timeout=NAV_TIMEOUT_MS, wait_until="domcontentloaded")
            return {"ok": True, **await self.where(page)}
        if action == "goto":
            refused = self.guard.refusal(str(request["url"]), job=bool(self.owner.get(int(request["tab"])))) if self.guard is not None else None
            if refused:
                return {"ok": False, "error": refused}
            if self.guard is not None and not self.owner.get(int(request["tab"])):
                tab_id = int(request["tab"])
                target = str(request["url"])
                if tab_id in self.local_ctx and target != "about:blank" and not self.guard.is_local(target):
                    return {"ok": False, "error": f"blocked: this tab is on a local address and does not move on to {target}: open that address in a new tab."}
                if tab_id not in self.local_ctx and self.guard.is_local(target):  # a public tab's context has no secret: the local page gets a context (and a page) of its own, under the same tab number
                    if len(self.local_ctx) >= MAX_LOCAL:
                        return {"ok": False, "error": f"{MAX_LOCAL} local pages are open already: close one first"}
                    fresh_context = await self.make_context("local")
                    fresh = await fresh_context.new_page()
                    old, self.pages[tab_id], self.local_ctx[tab_id] = page, fresh, fresh_context
                    self.watch(tab_id, fresh)
                    self.watch_landing(tab_id, fresh)
                    page = fresh
                    try:
                        await old.close(run_before_unload=False)
                    except Exception:  # noqa: BLE001
                        pass
            if self.guard is not None:
                self.guard.grant(page, str(request["url"]))
            try:
                response = await page.goto(str(request["url"]), timeout=NAV_TIMEOUT_MS, wait_until="domcontentloaded")
            except Exception as error:  # noqa: BLE001
                if int(request["tab"]) in self.landed:
                    self.landed.discard(int(request["tab"]))
                    return {"ok": False, "error": f"blocked: {request['url']} sent the page to a public address, so the tab was closed (a local page never moves on to a public one: open that address in a new tab)."}
                return {"ok": False, "error": f"could not open {request['url']}: {str(error).splitlines()[0][:200]}"}
            await self.settle(page)
            status = response.status if response else None
            self.walls.loaded(int(request["tab"]), str(request["url"]), status, page.url)
            return {"ok": True, "tab": int(request["tab"]), "url": page.url, "title": await page.title(), "status": status, **await self.walls.check(page, int(request["tab"]))}
        if action == "find":
            text = str(request.get("text") or "").strip()
            if not text:
                return {"ok": False, "error": "browser_find needs the words to look for"}
            return {"ok": True, **await self.run_script(page, "find", text)}
        if action == "wait":
            what = request.get("for") if request.get("for") in ("load", "text", "ref") else "load"
            if what == "text" and not str(request.get("text") or "").strip():
                return {"ok": False, "error": "waiting for text needs the text"}
            if what == "ref" and request.get("ref") is None:
                return {"ok": False, "error": "waiting for an element needs its number (ref)"}
            seconds = min(MAX_WAIT_S, max(0.1, float(request.get("ms") or 5000) / 1000))
            until = asyncio.get_running_loop().time() + seconds
            found = False
            while True:
                try:
                    found = bool(await self.run_script(page, "check", {"for": what, "text": request.get("text"), "ref": request.get("ref")}))
                except Exception:  # noqa: BLE001  the page is changing under us: ask again
                    found = False
                if found or asyncio.get_running_loop().time() >= until:
                    break
                await asyncio.sleep(0.25)
            return {"ok": True, "found": found, "for": what}
        if action == "eval":
            value = await page.evaluate(str(request["js"]))
            text = json.dumps(value, default=str) if not isinstance(value, str) else value
            return {"ok": True, "result": text[:MAX_EVAL_CHARS]}
        if action == "close":
            await page.close()
            del self.pages[int(request["tab"])]
            await self.free_local(request["tab"])
            return {"ok": True}
        return {"ok": False, "error": f"unknown action {action!r}"}


async def serve() -> None:
    tabs = Tabs()
    await tabs.start()
    lock = asyncio.Lock()  # one command at a time, in order

    async def client(reader: asyncio.StreamReader, writer: asyncio.StreamWriter) -> None:
        try:
            request = json.loads((await reader.readline()).decode())
            async with lock:
                try:
                    answer = await asyncio.wait_for(tabs.handle(request), ACTION_TIMEOUT_S)
                except asyncio.TimeoutError:
                    await tabs.drop(request.get("tab"))
                    answer = {"ok": False, "error": f"{request.get('action')} took more than {ACTION_TIMEOUT_S:.0f} seconds (the page may be stuck): its tab was closed"}
                except Exception as error:  # noqa: BLE001  a bad page must never stop the browser
                    answer = {"ok": False, "error": str(error).splitlines()[0][:300] if str(error) else type(error).__name__}
            writer.write((json.dumps(answer) + "\n").encode())
            await writer.drain()
        finally:
            writer.close()

    if os.path.exists(SOCKET):
        os.remove(SOCKET)
    server = await asyncio.start_unix_server(client, SOCKET)
    async with server:
        await server.serve_forever()


def call(payload: str) -> None:
    with socket.socket(socket.AF_UNIX) as sock:
        sock.settimeout(120)
        sock.connect(SOCKET)
        sock.sendall(payload.encode() + b"\n")
        data = b""
        while not data.endswith(b"\n"):
            chunk = sock.recv(1 << 20)
            if not chunk:
                break
            data += chunk
    sys.stdout.write(data.decode())


def ping() -> None:
    """Exit 0 only if the daemon ANSWERS. A socket file can be left behind by a daemon that is gone."""
    try:
        with socket.socket(socket.AF_UNIX) as sock:
            sock.settimeout(5)
            sock.connect(SOCKET)
    except OSError:
        sys.exit(1)


if __name__ == "__main__":
    if len(sys.argv) >= 2 and sys.argv[1] == "serve":
        asyncio.run(serve())
    elif len(sys.argv) == 2 and sys.argv[1] == "ping":
        ping()
    elif len(sys.argv) == 3 and sys.argv[1] == "call":
        call(sys.argv[2])
    else:
        sys.exit("usage: headless_daemon.py serve | ping | call '<json>'")
