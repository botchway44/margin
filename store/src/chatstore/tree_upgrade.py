"""The model pass of the summary tree runs in the background, one node at a time, and only when the chat model is idle (like the
notebook's page summaries): a compaction never waits for it, and the small model never competes with the chat for memory.
A pass that cannot run now (the model is busy, or nothing says it is idle) (the model is busy, no writer is set up) is tried again; a node whose pass failed NODE_MODEL_TRIES times stays code-made."""

from __future__ import annotations

import threading
import time
from collections.abc import Callable

from .chatdirs import ChatDirs
from .memory_tree import pending, upgrade
from .node_writer import NodeWriter

WAIT_SECONDS = 15.0
MAX_WAIT_SECONDS = 900.0


class Upgrader:
    def __init__(self, dirs: ChatDirs, writer: Callable[[], NodeWriter | None], model_idle: Callable[[], bool] | None,
                 sleep: Callable[[float], None] = time.sleep, background: bool = True) -> None:
        self.dirs, self.writer, self.model_idle, self.sleep, self.background = dirs, writer, model_idle, sleep, background
        self._running: set[str] = set()
        self._lock = threading.Lock()

    def submit(self, conv: str) -> bool:
        """Start the model pass for this chat's pending nodes (a thread), unless one is already running. False when nothing was started."""
        with self._lock:
            if conv in self._running or not pending(self.dirs, conv) or self.writer() is None:
                return False  # nothing to improve, or no model to do it with
            self._running.add(conv)
        if self.background:
            threading.Thread(target=self._run, args=(conv,), daemon=True, name=f"tree-upgrade-{conv[:8]}").start()
        else:
            self._run(conv)
        return True

    def running(self, conv: str) -> bool:
        with self._lock:
            return conv in self._running

    def _run(self, conv: str) -> None:
        try:
            waited = 0.0
            for index in pending(self.dirs, conv):
                while self.model_idle is None or not self.model_idle():  # no way to tell counts as busy (the notebook does the same): never compete with the chat
                    if waited >= MAX_WAIT_SECONDS:
                        return  # a later compaction or the next open of the chat asks again
                    self.sleep(WAIT_SECONDS)
                    waited += WAIT_SECONDS
                writer = self.writer()
                if writer is None:
                    return
                upgrade(self.dirs, conv, index, writer)
        finally:
            with self._lock:
                self._running.discard(conv)
