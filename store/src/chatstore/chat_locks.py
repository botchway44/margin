"""One lock per chat, in a table that cannot grow without bound (C-202): two chats are read at the same time, one chat is read one reply at a time."""

from __future__ import annotations

import threading

LOCKS_MAX = 256  # chats whose lock is remembered; beyond it, idle locks of the oldest chats are dropped


class ChatLocks:
    def __init__(self, limit: int = LOCKS_MAX) -> None:
        self._limit = limit
        self._guard = threading.Lock()
        self._locks: dict[str, threading.Lock] = {}
        self._users: dict[str, int] = {}  # chat -> threads holding or waiting for its lock (a lock in use is never dropped)

    def hold(self, chat: str) -> "_Held":
        """`with locks.hold(chat):` the chat's lock, taken and released around the block."""
        return _Held(self, chat)

    def size(self) -> int:
        with self._guard:
            return len(self._locks)

    def _enter(self, chat: str) -> threading.Lock:
        with self._guard:
            lock = self._locks.pop(chat, None) or threading.Lock()
            self._locks[chat] = lock  # most recently used last
            self._users[chat] = self._users.get(chat, 0) + 1
            for old in list(self._locks):
                if len(self._locks) <= self._limit:
                    break
                if not self._users.get(old):
                    del self._locks[old]
                    self._users.pop(old, None)
            return lock

    def _leave(self, chat: str) -> None:
        with self._guard:
            self._users[chat] = self._users.get(chat, 1) - 1
            if self._users[chat] <= 0:
                self._users.pop(chat, None)


class _Held:
    def __init__(self, locks: ChatLocks, chat: str) -> None:
        self._locks, self._chat = locks, chat
        self._lock: threading.Lock | None = None

    def __enter__(self) -> None:
        self._lock = self._locks._enter(self._chat)
        self._lock.acquire()

    def __exit__(self, *_: object) -> None:
        if self._lock is not None:
            self._lock.release()
        self._locks._leave(self._chat)
