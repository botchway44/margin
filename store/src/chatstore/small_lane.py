"""The small model lane: the small summary model does one job at a time, and a person's own request comes before any background job (C-23, plan 3.10).

The small model's server runs one request at a time (`-np 1`, ondemand.py). A background pre-summary (a "draft"), the summary-tree upgrader, the pin observer,
the notebook page summaries and "Learn from my chats" all use it, and none of them knew about the others. Now each takes this lane for the length of ONE call:

  background()  a background taker. If the lane is taken it does NOT wait: it raises LaneBusy and its caller tries again later.
  foreground()  a request the person made (compaction on Send, the Compact button). It cancels a background holder, waits for it to let go (the holder's call polls
                `hold.cancel` and closes its request, summary_call.py), then runs. It never cancels another foreground holder: it waits for it.

The hold in use is also kept in a ContextVar, so the call made inside the `with` (summarize.py) can see its own `cancel` flag without every caller passing it down.
"""

from __future__ import annotations

import contextlib
import threading
import time
from collections.abc import Callable, Iterator
from contextvars import ContextVar
from dataclasses import dataclass, field

FOREGROUND_WAIT_SECONDS = 650.0  # a person's call waits at most this long for the lane (a summary call itself times out at 600 s)


class LaneBusy(Exception):
    """The small model is taken by another job; try again later."""


class NobodyWaiting(Exception):
    """A person's call was waiting for the lane and the page that asked hung up: it stops waiting, so the small model is not loaded for nobody."""


@dataclass(frozen=True)
class Hold:
    foreground: bool
    label: str = ""  # who holds it, for cancel_background (only "Learn from my chats" sets one)
    cancel: threading.Event = field(default_factory=threading.Event)  # set when a person's call needs the lane: the holder's call stops


current: ContextVar[Hold | None] = ContextVar("small_lane_hold", default=None)


class SmallLane:
    def __init__(self, clock: Callable[[], float] = time.monotonic) -> None:
        self._clock = clock
        self._changed = threading.Condition()
        self._holder: Hold | None = None

    def busy(self) -> bool:
        with self._changed:
            return self._holder is not None

    def when_free(self, free: Callable[[], bool]) -> Callable[[], bool]:
        """`free` and this lane not taken: the idle check of a background job that waits (it is checked again, so it waits in its own idle wait)."""
        return lambda: not self.busy() and free()

    @contextlib.contextmanager
    def background(self, label: str = "") -> Iterator[Hold]:
        with self._changed:
            if self._holder is not None:
                raise LaneBusy("the small model is busy with another job")
            hold = self._holder = Hold(False, label)
        yield from self._run(hold)

    def cancel_background(self, label: str) -> None:
        """Stop the background holder that took the lane under this label (never a person's own call, never another label)."""
        with self._changed:
            holder = self._holder
            if holder is not None and not holder.foreground and label and holder.label == label:
                holder.cancel.set()

    @contextlib.contextmanager
    def foreground(self, wait: float = FOREGROUND_WAIT_SECONDS, gone: Callable[[], bool] | None = None) -> Iterator[Hold]:
        """`gone` says whether the page that asked has hung up; it is asked on each turn of the wait, and a yes raises NobodyWaiting."""
        end = self._clock() + wait
        with self._changed:
            while self._holder is not None:
                if gone is not None and gone():
                    raise NobodyWaiting("the page hung up while waiting for the small model")
                if not self._holder.foreground:
                    self._holder.cancel.set()
                left = end - self._clock()
                if left <= 0:
                    raise LaneBusy("the small model is still busy")
                self._changed.wait(min(left, 0.2))
            hold = self._holder = Hold(True)
        yield from self._run(hold)

    def _run(self, hold: Hold) -> Iterator[Hold]:
        token = current.set(hold)
        try:
            yield hold
        finally:
            current.reset(token)
            with self._changed:
                self._holder = None
                self._changed.notify_all()
