"""The headless browser. It runs INSIDE the browser container and is driven from outside with `docker exec`.

    python3 headless_daemon.py serve            keeps one Chromium open and answers on a unix socket
    python3 headless_daemon.py call '<json>'    sends one request to it and prints the answer

A request is {"action": ..., ...}; the answer is {"ok": true, ...} or {"ok": false, "error": "..."}.
Tabs are numbered 1, 2, 3 ... and live until closed. All traffic goes through the egress proxy
(PROXY_URL), which refuses private addresses, so this browser cannot reach the Mac or other containers.
"""

from __future__ import annotations

import asyncio
import base64
import json
import os
import socket
import sys

SOCKET = "/tmp/agent-browser.sock"
PAGE_SCRIPT = "/opt/agent/page_script.js"
PROXY_URL = os.environ.get("PROXY_URL", "http://proxy:3128")
NAV_TIMEOUT_MS = 30_000
ACTION_TIMEOUT_S = float(os.environ.get("ACTION_TIMEOUT_S", "60"))  # a page that hangs must not freeze the browser for good
MAX_SHOT_HEIGHT = 6000  # a full-page screenshot of a very tall page is cut here
MAX_EVAL_CHARS = 4000
MAX_PRIVATE = 8  # private contexts alive at once


class Tabs:
    def __init__(self) -> None:
        self.playwright = None
        self.browser = None
        self.context = None
        self.pages: dict[int, object] = {}
        self.owner: dict[int, str | None] = {}  # tab -> the private run that opened it (None: the chat's own)
        self.private: dict[str, object] = {}  # run id -> its own context: no shared cookies, logins or tabs
        self.next_id = 1
        self.script = open(PAGE_SCRIPT, encoding="utf-8").read()

    async def start(self) -> None:
        from playwright.async_api import async_playwright

        self.playwright = await async_playwright().start()
        # the container is the sandbox, so Chromium's own sandbox (which needs privileges) is turned off
        self.browser = await self.playwright.chromium.launch(args=["--no-sandbox", "--disable-dev-shm-usage"], proxy={"server": PROXY_URL})
        self.context = await self.browser.new_context(viewport={"width": 1280, "height": 800})

    def page(self, tab: object):
        try:
            return self.pages[int(tab)]
        except (KeyError, TypeError, ValueError) as error:
            raise ValueError(f"there is no tab {tab}; open one with action open") from error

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
        except (KeyError, TypeError, ValueError):
            return
        try:
            await asyncio.wait_for(page.close(run_before_unload=False), 10)
        except Exception:  # noqa: BLE001  it is being thrown away anyway
            pass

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
                    self.private[run] = await self.browser.new_context(viewport={"width": 1280, "height": 800})
                context = self.private[run]
            else:
                context = self.context
            page = await context.new_page()
            tab = self.next_id
            self.next_id += 1
            self.pages[tab] = page
            self.owner[tab] = run
            try:
                response = await page.goto(str(request["url"]), timeout=NAV_TIMEOUT_MS, wait_until="domcontentloaded")
            except Exception as error:  # noqa: BLE001
                await page.close()
                del self.pages[tab]
                self.owner.pop(tab, None)
                return {"ok": False, "error": f"could not open {request['url']}: {str(error).splitlines()[0][:200]}"}
            await self.settle(page)
            status = response.status if response else None
            return {"ok": True, "tab": tab, "url": page.url, "title": await page.title(), "status": status}
        if action == "tabs":
            return {"ok": True, "tabs": [{"tab": t, "url": p.url, "title": await p.title()} for t, p in self.pages.items() if self.owner.get(t) == run]}
        try:
            if self.owner.get(int(request.get("tab"))) != run:  # the chat cannot touch a run's tabs, nor a run the chat's
                raise ValueError
        except (TypeError, ValueError):
            return {"ok": False, "error": f"there is no tab {request.get('tab')}; open one with action open"}
        page = self.page(request.get("tab"))
        if action == "snapshot":
            return {"ok": True, **await self.run_script(page, "snapshot")}
        if action == "screenshot":
            if request.get("fullPage") is True:
                height = min(MAX_SHOT_HEIGHT, int(await page.evaluate("document.documentElement.scrollHeight")))
                png = await page.screenshot(full_page=True, clip={"x": 0, "y": 0, "width": 1280, "height": height}, type="png")
            else:
                png = await page.screenshot(type="png")
            return {"ok": True, "png": base64.b64encode(png).decode()}
        if action == "click":
            where = await self.run_script(page, "rect", request.get("ref"))
            if where is None:
                return {"ok": False, "error": f"there is no element {request.get('ref')} on this page: take a new snapshot"}
            await page.mouse.click(where["x"], where["y"])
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
            pixels = 700 if request.get("direction") != "up" else -700
            await page.mouse.wheel(0, pixels)
            return {"ok": True}
        if action == "back":
            await page.go_back(timeout=NAV_TIMEOUT_MS)
            return {"ok": True, **await self.where(page)}
        if action == "eval":
            value = await page.evaluate(str(request["js"]))
            text = json.dumps(value, default=str) if not isinstance(value, str) else value
            return {"ok": True, "result": text[:MAX_EVAL_CHARS]}
        if action == "close":
            await page.close()
            del self.pages[int(request["tab"])]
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
