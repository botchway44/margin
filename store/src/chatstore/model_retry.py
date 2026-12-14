"""When the chat model fails, re-check it a few times before saying it is down (C-172).

Today's rule, in plain words: the first bad answer (failing or down) starts a countdown. Try 1 is 5 seconds later, try 2 is 15 seconds
after that, try 3 is 45 seconds after that. Each try is a FRESH look (ModelHealth.recheck, never the 30 s cache). A try that finds the
model working ends it. After try 3 fails the phase is `gave_up`: it stays there, with no more tries, until the model answers. It never loops, and the person always sees the state.

  idle      nothing is wrong (or nothing has gone wrong since the last good answer)
  retrying  a countdown is running: `attempt` tries done so far, `nextInSeconds` until the next one
  gave_up   all tries failed: the model is down for good until someone restarts it

What it does NOT do: restart anything. A try is only a fresh look. A model that DIED (nothing answers) is restarted by the app's own
watchdog (desktop/store-keeper.js, C-187), which also never touches a model it did not need to start; this file only makes the state
visible on Home. A model that is alive but failing is never restarted automatically: after the last try the person gets a Restart button.

Time moves only when something asks (the page and the desktop app both poll the health route every few seconds), so a try is as late
as the next poll. A model that is `loading` is neither good nor bad: a restart is under way, so no try is used and the clock waits.
Every step is a line in the model's own log (source `model-health`): retry.start, retry.try, retry.gave_up, retry.reset.
"""

from __future__ import annotations

import threading
from collections.abc import Callable
from typing import Literal, Protocol

from . import sourcelog

DELAYS = (5.0, 15.0, 45.0)  # the wait before try 1, try 2, try 3

Phase = Literal["idle", "retrying", "gave_up"]


class HealthSource(Protocol):
    def check(self) -> dict: ...

    def recheck(self) -> dict: ...


class ModelRetry:
    def __init__(self, health: HealthSource, clock: Callable[[], float], delays: tuple[float, ...] = DELAYS, paused: Callable[[], bool] = lambda: False) -> None:
        self.health = health
        self.clock = clock
        self.delays = delays
        self.paused = paused  # True while a model switch is pending: the model is down on purpose, so no countdown starts and no try is used
        self._lock = threading.Lock()
        self._trying = threading.Lock()  # one try at a time: a try can take as long as a probe
        self._phase: Phase = "idle"
        self._attempt = 0
        self._due = 0.0

    def answer(self) -> dict:
        """The model's health, plus `retry`: {phase, attempt, of, nextInSeconds}. Advances the countdown when a try is due."""
        base = self.health.check()
        state = base["state"]
        if state == "ok":
            self._reset(base)
        elif state == "loading" or self.paused():
            pass  # a restart is loading it: no try is used, and `gave_up` stays (a restart that comes up failing must not start a new round)
        else:
            base = self._bad(base)
        return {**base, "retry": self._view()}

    def _view(self) -> dict:
        with self._lock:
            wait = round(max(0.0, self._due - self.clock())) if self._phase == "retrying" else None
            return {"phase": self._phase, "attempt": self._attempt, "of": len(self.delays), "nextInSeconds": wait}

    def _reset(self, base: dict) -> None:
        with self._lock:
            was, self._phase, self._attempt = self._phase, "idle", 0
        if was != "idle":
            sourcelog.write("model-health", "retry.reset", state=base["state"])

    def _bad(self, base: dict) -> dict:
        now = self.clock()
        with self._lock:
            if self._phase == "idle":
                self._phase, self._attempt, self._due = "retrying", 0, now + self.delays[0]
                started = True
            else:
                started = False
            due = self._phase == "retrying" and now >= self._due
        if started:
            sourcelog.write("model-health", "retry.start", state=base["state"], error=base["error"], first_try_in=int(self.delays[0]))
        if not due or not self._trying.acquire(blocking=False):
            return base
        try:
            return self._try(base)
        finally:
            self._trying.release()

    def _try(self, base: dict) -> dict:
        fresh = self.health.recheck()
        with self._lock:
            self._attempt += 1
            attempt = self._attempt
        sourcelog.write("model-health", "retry.try", attempt=attempt, of=len(self.delays), state=fresh["state"], error=fresh["error"])
        if fresh["state"] == "ok":
            self._reset(fresh)
            return fresh
        with self._lock:
            if attempt >= len(self.delays):
                self._phase = "gave_up"
            else:
                self._due = self.clock() + self.delays[attempt]
        if attempt >= len(self.delays):
            sourcelog.write("model-health", "retry.gave_up", tries=attempt, state=fresh["state"], error=fresh["error"])
        return fresh
