"""The signed-in browser bridge: how a scheduled run uses the browser the person signed in to.

That browser is a window of the desktop app (Electron), which the store cannot drive. So a run that needs it puts each
browser request in a queue here; the desktop app long-polls the queue, does the request in its own browser, and posts the
answer back. Only while the desktop app is open: with no app polling, a request fails at once with a clear error.

This queue never falls back by itself, and a run never switches browsers in the middle: if the app closes during a run, the
call fails. The choice is made ONCE, at the start of a run, by AgentRunner (agent_run.py `_pin_unavailable`): when the app is not
connected then, and the hidden browser is granted too, the whole run uses the hidden browser (signed out) and says so in its
result. A job never moves the other way, from the hidden browser to this one.

Who may do what:
  * only code inside the store (the scheduler's runner) can put a request in: there is no HTTP route for it;
  * HTTP can only (1) register the app with a random token it made at start (the latest token wins), (2) fetch the next
    request and (3) answer one. Every fetch and answer must carry that token.
"""

from __future__ import annotations

import hmac
import queue
import secrets
import threading
import time
from collections.abc import Callable

from . import sourcelog

CONNECTED_SECONDS = 10  # the app counts as connected if it asked for work this recently (or is asking right now)
POLL_SECONDS = 25
NOT_OPEN = "the signed-in browser needs the Margin app to be open"


class BridgeError(ValueError):
    """The request cannot be done (bad token, unknown request...)."""


class SignedInBrowser:
    def __init__(self, clock: Callable[[], float] = time.monotonic) -> None:
        self.clock = clock
        self._lock = threading.Lock()
        self._token: str | None = None
        self._last_poll = float("-inf")
        self._polling = 0
        self._queue: queue.Queue[dict] = queue.Queue()
        self._waiting: dict[str, dict] = {}  # request id -> {"event": Event, "reply": dict | None}

    # ---- the desktop app's side (over HTTP) ----------------------------------------------------

    def hello(self, token: object) -> None:
        if not isinstance(token, str) or len(token) < 16:
            raise BridgeError("the token must be a random text of at least 16 characters")
        with self._lock:
            # A new app may take over the pairing only when no app is connected right now (it has not asked for work for
            # a few seconds): otherwise any program on this Mac could say hello and steal the signed-in browser's requests.
            # The connected app itself may say hello again with its own token.
            known = self._token
            taken = known is not None and not hmac.compare_digest(known.encode(), token.encode())
            if taken and (self._polling > 0 or self.clock() - self._last_poll <= CONNECTED_SECONDS):
                raise BridgeError("another Margin app is already connected: quit it first, or wait a few seconds")
            self._token = token
            self._last_poll = self.clock()
            stale, self._queue = self._queue, queue.Queue()
        while not stale.empty():  # requests meant for the previous app instance: answer them as failed
            self._finish(stale.get_nowait()["id"], {"ok": False, "error": NOT_OPEN})

    def check(self, token: object) -> None:
        """Raises BridgeError unless `token` is the one the desktop app paired with (other routes that only the app may use, e.g. Google connect)."""
        self._check(token)

    def _check(self, token: object) -> None:
        with self._lock:
            known = self._token
        if known is None or not isinstance(token, str) or not hmac.compare_digest(known.encode(), token.encode()):
            raise BridgeError("the bridge token is not valid: say hello first")

    def next(self, token: object, wait: float = POLL_SECONDS) -> dict | None:
        """The next request for the app, waiting up to `wait` seconds. None when there is nothing."""
        self._check(token)
        with self._lock:
            self._polling += 1
            self._last_poll = self.clock()
        try:
            return self._queue.get(timeout=max(0.0, wait))
        except queue.Empty:
            return None
        finally:
            with self._lock:
                self._polling -= 1
                self._last_poll = self.clock()

    def result(self, token: object, request_id: object, reply: object) -> None:
        self._check(token)
        if not isinstance(request_id, str) or not isinstance(reply, dict):
            raise BridgeError("a request id and a reply are needed")
        if not self._finish(request_id, reply):
            raise BridgeError("nobody is waiting for that request")

    def _finish(self, request_id: str, reply: dict) -> bool:
        with self._lock:
            slot = self._waiting.get(request_id)
            if slot is None or slot["reply"] is not None:
                return False
            slot["reply"] = reply
        slot["event"].set()
        return True

    # ---- the scheduler's side (in the store) ---------------------------------------------------

    def connected(self) -> bool:
        with self._lock:
            return self._token is not None and (self._polling > 0 or self.clock() - self._last_poll <= CONNECTED_SECONDS)

    def run(self, request: dict, timeout: float = 120.0) -> dict:
        """Same call as HeadlessBrowser.run: returns the browser's reply, or {"ok": False, "error": ...}. Never raises.
        Each call leaves a line in browser.log: the action, the outcome and the time (never the page or the site)."""
        began = time.monotonic()
        done = self._run(request, timeout)
        sourcelog.write("browser", "call.finish" if done.get("ok") else "call.failed", kind="signed-in", action=request.get("action"),
                        ok=done.get("ok"), reason="" if done.get("ok") else str(done.get("error", ""))[:120], seconds=time.monotonic() - began)
        return done

    def _run(self, request: dict, timeout: float) -> dict:
        if not self.connected():
            return {"ok": False, "error": f"{NOT_OPEN}: open it and the job will try again next time"}
        request_id = secrets.token_hex(8)
        slot: dict = {"event": threading.Event(), "reply": None}
        with self._lock:
            self._waiting[request_id] = slot
        self._queue.put({**request, "id": request_id})
        deadline = self.clock() + timeout
        try:
            while True:
                if slot["event"].wait(min(1.0, max(0.0, deadline - self.clock()))):
                    return slot["reply"] or {"ok": False, "error": "no answer"}
                if not self.connected():
                    return {"ok": False, "error": f"{NOT_OPEN} (it closed during the job)"}
                if self.clock() >= deadline:
                    return {"ok": False, "error": f"the signed-in browser did not answer within {int(timeout)} seconds"}
        finally:
            with self._lock:
                self._waiting.pop(request_id, None)
