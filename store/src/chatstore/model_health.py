"""Is the chat model really working? One answer for everything that shows it (Systems, Home, the chat, job and Catch me up wording).

llama-server can be ALIVE (/health says ok) while every request fails (a GPU "Compute error" returns HTTP 500). Showing that as a
green "Running" hid a model nobody could use. So there are four states:

  ok       it answers
  loading  the process is up but still loading the model (/health says 503)
  failing  alive, but a real request fails: the server's own words are kept in `error`
  down     nothing answers on the port

How the state is found, cheapest first:
  1. /health. Nothing answers -> down. 503 -> loading. Both also forget any old failure (it was a different process).
  2. A real request that failed with a server error is remembered (`note_failure`, called by ModelGate.chat and by the chat page through
     POST /api/model/health/report). Until a later real request or probe succeeds, the state is `failing` at once, with no probe.
  3. Otherwise ONE tiny real completion (max_tokens 1), at most once per PROBE_GAP_SECONDS. It never runs while the person is chatting
     (the gate says so) and never while a slot is busy: a busy slot is a model that is working, which counts as ok.
Each change of state is one line in its own log (`model-health.log`, the Logs tab 'Model health'): the state, how many requests failed, and the server's words.
The result is cached, so a page that asks every few seconds costs one tiny completion every 30 seconds at most.
"""

from __future__ import annotations

import http.client
import json
import threading
import urllib.error
import urllib.request
from collections.abc import Callable
from typing import TYPE_CHECKING, Literal
from urllib.parse import urlparse

from . import sourcelog

if TYPE_CHECKING:
    from .model_gate import ModelGate

PROBE_GAP_SECONDS = 30.0
PROBE_TIMEOUT = 20.0
HEALTH_TIMEOUT = 1.5

HealthState = Literal["ok", "loading", "failing", "down"]


def server_words(body: bytes) -> str:
    """The server's own error text out of a reply body: {"error": {"message": ...}}, {"error": "..."} or plain text. Short."""
    text = body.decode("utf-8", "replace").strip()
    try:
        data = json.loads(text)
    except ValueError:
        return text[:200]
    error = data.get("error") if isinstance(data, dict) else None
    if isinstance(error, dict):
        error = error.get("message")
    return str(error)[:200] if isinstance(error, str) and error else text[:200]


class ModelHealth:
    def __init__(self, url: str, gate: ModelGate, clock: Callable[[], float]) -> None:
        self.url = url.rstrip("/")
        self.gate = gate
        self.clock = clock
        self._lock = threading.Lock()
        self._probing = threading.Lock()  # one probe at a time
        self._failure: tuple[float, str] | None = None  # (when, the server's words): the last real failure not yet cleared
        self._probe: tuple[float, bool, str] | None = None  # (when, answered, the server's words)
        self._failures = 0  # failed real requests and probes since the model last answered
        self._worked: tuple[str, ...] | None = None  # the model's work counters at the last probe that answered (model_slots.py)
        self._logged: HealthState | None = None  # the state the log last recorded: one line per CHANGE, never one per poll

    # ---- what real requests tell us -------------------------------------------------------------
    def note_failure(self, error: str) -> None:
        with self._lock:
            self._failure = (self.clock(), error[:200])
            self._failures += 1

    def note_success(self) -> None:
        with self._lock:
            self._failure = None
            self._failures = 0
            self._probe = (self.clock(), True, "")

    # ---- the answer -----------------------------------------------------------------------------
    def _alive(self) -> HealthState | None:
        """None when /health says ok; else down or loading."""
        try:
            with urllib.request.urlopen(f"{self.url}/health", timeout=HEALTH_TIMEOUT):
                return None
        except urllib.error.HTTPError as error:
            return "loading" if error.code == 503 else None  # any other HTTP answer means a live server
        except (OSError, http.client.HTTPException, ValueError):
            return "down"

    def _complete(self) -> tuple[bool, str]:
        """ONE tiny real completion. (answered, the server's words when it failed). A timeout is not a failure: the model is just busy."""
        body = json.dumps({"model": "local", "messages": [{"role": "user", "content": "hi"}], "max_tokens": 1, "temperature": 0, "stream": False}).encode()
        request = urllib.request.Request(f"{self.url}/v1/chat/completions", body, {"content-type": "application/json"}, method="POST")
        try:
            with urllib.request.urlopen(request, timeout=PROBE_TIMEOUT):
                return True, ""
        except urllib.error.HTTPError as error:
            return False, f"HTTP {error.code}: {server_words(error.read())}"
        except (OSError, http.client.HTTPException):
            return True, ""

    def check(self) -> dict:
        answer = self._check()
        self._record(answer)
        return answer

    def recheck(self) -> dict:
        """A FRESH look, for a retry try (model_retry.py): forget the cached probe and the remembered failure, then probe now.
        While the person is chatting or a slot is busy it cannot probe, so it answers from what it already knows (a busy model is working)."""
        if self._may_probe():
            with self._lock:
                self._failure = None
                self._probe = None
        return self.check()

    def _record(self, answer: dict) -> None:
        """The model's own log (sourcelog, source 'model-health'): a line when the state changes, with how many requests failed and the server's words."""
        with self._lock:
            if answer["state"] == "ok":
                done, self._failures = self._failures, 0
            else:
                done = self._failures
            changed, self._logged = self._logged != answer["state"], answer["state"]
        if changed:
            sourcelog.write("model-health", "state.change", state=answer["state"], failures=done, error=answer["error"])

    def _check(self) -> dict:
        now = self.clock()
        alive = self._alive()
        if alive is not None:  # a different process from the one that failed: forget it
            with self._lock:
                self._failure = None
                self._probe = None
            return self._answer(alive, "")
        with self._lock:
            failure, probe = self._failure, self._probe
        pending = failure is not None and (probe is None or probe[0] <= failure[0])  # a real failure nothing has answered since
        if failure is not None and pending and now - failure[0] < PROBE_GAP_SECONDS:
            return self._answer("failing", failure[1])  # at once, no probe: a real request just failed
        if probe is not None and not pending and now - probe[0] < PROBE_GAP_SECONDS:
            return self._cached(probe)
        if probe is not None and probe[1] and not pending and self._worked is not None and self.gate.slots.fingerprint() == self._worked:
            return self._cached(probe)  # nothing ran since it answered: another request would only keep it from sleeping
        if not self._may_probe() or not self._probing.acquire(blocking=False):
            return self._answer("failing", failure[1]) if failure is not None and pending else self._cached(probe)
        try:
            answered, words = self._complete()
            self._worked = self.gate.slots.fingerprint() if answered else None
            with self._lock:
                self._probe = (self.clock(), answered, words)
                self._failure = None
                if not answered:
                    self._failures += 1
            return self._cached(self._probe)
        finally:
            self._probing.release()

    def _may_probe(self) -> bool:
        """Only when the person is not chatting and no slot is working: a busy slot is a working model, so it counts as ok."""
        return not self.gate.person_active() and self.gate.slot_state() == "free"

    def _cached(self, probe: tuple[float, bool, str] | None) -> dict:
        if probe is not None and not probe[1]:
            return self._answer("failing", probe[2])
        return self._answer("ok", "")

    def _answer(self, state: HealthState, error: str) -> dict:
        return {"state": state, "error": error, "checkedAt": self.clock()}
