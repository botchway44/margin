"""The person comes first: one gate in front of the chat model for everything that runs in the background.

Background callers (scheduled jobs and Catch me up, which is a job, in agent_run.py; page summaries in server.py) ask
`is_free()` before they start a step. The chat page calls `interactive()` (POST /api/model/interactive) when the person
starts typing or sends. From then on:

  1. `is_free()` is False until the person has been idle for IDLE_SECONDS, so no new background step starts, and
  2. a background model call that is already running is cancelled by closing its HTTP stream. llama-server notices the
     closed connection and stops generating, so the person's turn starts at once. The step is tried again later; that is
     cheap because llama-server keeps the job's prompt prefix in its cache (docs/plans/gpu-offload.md).

Only the model call can be cancelled: a stream is registered while `chat()` is reading it and not a moment longer. A tool
run is outside it, so it is never interrupted, and a tool call only exists once its whole reply has arrived, so a cancelled
step never leaves a half-done side effect.

One default for "can't tell": when /slots does not answer (llama-server is loading, busy with a long prefill, or off) the
model is NOT free. The person's own typing is tracked by interactive(), so this costs nothing while idle; callers that
would rather fail fast than wait (a dead model) decide that themselves from `slot_state()`.

Consolidation (consolidate.py) runs the `claude` command-line tool, not this model, so it does not go through the gate.
"""

from __future__ import annotations

import http.client
import json
import queue
import socket
import threading
import time
import urllib.error
import urllib.request
from collections.abc import Callable, Iterator
from typing import Literal
from urllib.parse import urlparse

from .model_health import ModelHealth, server_words
from .model_retry import ModelRetry

IDLE_SECONDS = 20  # how long the person must have been quiet before background work starts again

SlotState = Literal["free", "busy", "unknown"]


class ModelCancelled(Exception):
    """The person started using the model while a background call was reading: the call was closed, nothing was kept."""


class ModelUnreachable(Exception):
    """The model did not answer, or answered something that is not a reply."""


class ModelServerError(ModelUnreachable):
    """The model is up but answered a request with a server error (llama-server's "Compute error" is HTTP 500). `text` is the server's own words."""

    def __init__(self, status: int, text: str) -> None:
        super().__init__(f"HTTP {status}: {text}" if text else f"HTTP {status}")
        self.status = status


class _Call:
    def __init__(self) -> None:
        self.sock: socket.socket | None = None  # kept here: http.client drops conn.sock once the reply is streaming
        self.cancelled = False

    def cancel(self) -> None:
        self.cancelled = True
        sock = self.sock
        if sock is not None:
            try:
                sock.shutdown(socket.SHUT_RDWR)  # wakes a read that is blocked in another thread
            except OSError:
                pass


class ModelGate:
    def __init__(self, url: str, clock: Callable[[], float] = time.monotonic, idle_seconds: float = IDLE_SECONDS) -> None:
        self.url = url.rstrip("/")
        self.clock = clock
        self.idle_seconds = idle_seconds
        self._last: float | None = None
        self._started = clock()
        self.switching: Callable[[], bool] = lambda: False  # True while a model switch is pending (model_switch.py): the model is being replaced, so nothing starts
        self.listeners: list[Callable[[], None]] = []  # called each time the person starts using the model (server.py cancels the small-model work of "Learn from my chats")
        self._calls: set[_Call] = set()
        self._lock = threading.Lock()
        self.health = ModelHealth(self.url, self, clock)  # the one answer to "is the model really working?" (model_health.py)
        self.retry = ModelRetry(self.health, clock, paused=lambda: self.switching())  # the bounded re-checks when it fails (model_retry.py, C-172)

    def interactive(self) -> int:
        """The person is using the model now. Cancels the background calls in flight and returns how many."""
        with self._lock:
            self._last = self.clock()
            calls = list(self._calls)
        for call in calls:
            call.cancel()
        for listener in list(self.listeners):
            listener()
        return len(calls)

    def quiet_for(self, seconds: float) -> bool:
        """True when nobody has used the model for `seconds` (since the last interactive(), or since this gate was made)."""
        last = self._last if self._last is not None else self._started
        return self.clock() - last >= seconds

    def person_active(self) -> bool:
        last = self._last
        return last is not None and self.clock() - last < self.idle_seconds

    def slot_state(self, timeout: float = 1.5) -> SlotState:
        try:
            with urllib.request.urlopen(f"{self.url}/slots", timeout=timeout) as response:
                slots = json.load(response)
        except (OSError, ValueError):
            return "unknown"
        if not isinstance(slots, list):
            return "unknown"
        return "busy" if any(isinstance(s, dict) and s.get("is_processing") for s in slots) else "free"

    def is_free(self) -> bool:
        """True when background work may start: no model switch is under way, the person has been idle and llama-server says no slot is working."""
        return not self.switching() and not self.person_active() and self.slot_state() == "free"

    def chat(self, body: dict, timeout: float) -> dict:
        """POST a streamed /v1/chat/completions and return the assembled message. Raises ModelCancelled when interactive() closed it."""
        call = _Call()
        with self._lock:
            self._calls.add(call)
        try:
            message = self._read(call, {**body, "stream": True}, timeout)
            self.health.note_success()
            return message
        except ModelServerError as error:
            self.health.note_failure(str(error))
            raise
        finally:
            with self._lock:
                self._calls.discard(call)

    @staticmethod
    def _lines(call: _Call, response: http.client.HTTPResponse) -> Iterator[bytes]:
        """The reply line by line. A reader thread does the blocking reads and this side waits in short turns, because on macOS closing a
        socket does not reliably wake a read blocked in another thread: the cancelled call is simply left behind and dies with its socket."""
        lines: queue.Queue[bytes | BaseException | None] = queue.Queue()

        def read() -> None:
            try:
                while line := response.readline():
                    lines.put(line)
                lines.put(None)
            except (OSError, http.client.HTTPException, ValueError) as error:
                lines.put(error)
            except AttributeError as error:
                # http.client sets response.fp to None when the response closes under a blocked read, so readline() raises
                # "'NoneType' object has no attribute 'readline'" (2026-12-09 store.log). It means the reply was closed: say so as a
                # connection error, which _read already turns into ModelCancelled / ModelUnreachable, instead of a thread traceback.
                lines.put(ConnectionError(f"the reply was closed ({error})"))

        threading.Thread(target=read, daemon=True).start()
        while True:
            try:
                item = lines.get(timeout=0.2)
            except queue.Empty:
                if call.cancelled:
                    raise ModelCancelled()
                continue
            if call.cancelled:
                raise ModelCancelled()
            if item is None:
                return
            if isinstance(item, BaseException):
                raise item
            yield item

    def _read(self, call: _Call, body: dict, timeout: float) -> dict:
        parsed = urlparse(self.url)
        conn = http.client.HTTPConnection(parsed.hostname or "127.0.0.1", parsed.port or 80, timeout=timeout)
        content: list[str] = []
        calls: dict[int, dict] = {}
        done = False
        try:
            conn.request("POST", f"{parsed.path}/v1/chat/completions", json.dumps(body).encode(), {"content-type": "application/json"})
            call.sock = conn.sock
            if call.cancelled:
                call.cancel()
                raise ModelCancelled()
            response = conn.getresponse()
            if response.status != 200:
                if response.status >= 500:
                    raise ModelServerError(response.status, server_words(response.read(2000)))
                raise ModelUnreachable(f"HTTP {response.status}")
            if response.getheader("content-type", "").startswith("application/json"):  # a server that ignored stream:true
                return json.loads(response.read())["choices"][0]["message"]
            for line in self._lines(call, response):
                text = line.decode("utf-8", "replace").strip()
                if not text.startswith("data:"):
                    continue
                payload = text[5:].strip()
                if payload == "[DONE]":
                    done = True
                    break
                choices = json.loads(payload).get("choices") or []
                delta = choices[0].get("delta", {}) if choices else {}
                if delta.get("content"):
                    content.append(delta["content"])
                for piece in delta.get("tool_calls") or []:
                    entry = calls.setdefault(piece.get("index", 0), {"id": "", "type": "function", "function": {"name": "", "arguments": ""}})
                    entry["id"] = piece.get("id") or entry["id"]
                    function = piece.get("function") or {}
                    entry["function"]["name"] += function.get("name") or ""
                    entry["function"]["arguments"] += function.get("arguments") or ""
        except (OSError, http.client.HTTPException, ValueError, KeyError, IndexError, TypeError) as error:
            if call.cancelled:
                raise ModelCancelled() from error
            raise ModelUnreachable(str(error)) from error
        finally:
            conn.close()
        if not done:  # the stream ended without its last line: cut by us, or the server went away
            if call.cancelled:
                raise ModelCancelled()
            raise ModelUnreachable("the reply stopped before its end")
        return {"role": "assistant", "content": "".join(content), "tool_calls": [calls[i] for i in sorted(calls)]}
