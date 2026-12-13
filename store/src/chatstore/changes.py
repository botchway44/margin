"""The book of changes waiting for the person's approval (memory only), and the one way a change gets written.

A connector's tool only PREPARES a change: it reads the current values, makes a frozen record (change_record.py) and adds it here. Nothing
is written until the desktop app's signed approval arrives. Approving is one fixed sequence under the record's lock, and each step refuses
before the next can run:

  1. the signature verifies (the desktop app's key, over `change v1:<id>:<digest>`; a job-approval signature never counts);
  2. the digest in the request equals the digest of THIS record (so what was shown and signed is what is written);
  3. the change is still waiting (an approval writes ONCE) and has not expired;
  4. the tool is not Blocked now and the account still has the permission;
  5. the stale check: every cell is read again and must equal what the card showed, else NOTHING is written;
  6. the write (the connector's); 7. its answer is checked, and a partial result is reported, never retried.

Once step 2 passes the change is spent whatever happens next (written, stale, expired, failed): a signature is never reusable.
Undo is itself a change: it puts the old values back, needs its own card, signature and stale check, and is refused whole if anyone
changed a cell since Margin wrote it. The last 20 writes per chat can be undone; none of it survives a restart, because the old values
are private data and are never put on disk.

The book knows no service. A connector supplies a backend (the three things below); the permission lookup comes from the caller.
"""

from __future__ import annotations

import hmac
import secrets
import threading
import time
from collections import deque
from collections.abc import Callable, Mapping
from dataclasses import dataclass, field
from typing import Protocol

from . import sourcelog
from .change_record import (
    UNDO,
    WRITE,
    Cell,
    Change,
    Target,
    Value,
    display_value,
    same_value,
)
from .google_errors import CHAT_ONLY_REFUSAL

WAIT_SECONDS = 600
WAITING_PER_CHAT = 3
WAITING_IN_STORE = 50
CELLS_PER_MINUTE = 200
UNDO_KEPT = 20
KEEP_SECONDS = (
    6 * 3600
)  # a finished record that nothing can undo is forgotten after this
STATES = ("waiting", "written", "denied", "stale", "expired", "failed", "undone")


class ChangeError(ValueError):
    """A request about a change that cannot be done. `status` is the HTTP answer; the message is plain words."""

    def __init__(self, message: str, status: int = 400) -> None:
        super().__init__(message)
        self.status = status


class ChangeStale(ValueError):
    """The thing changed shape since the change was prepared (a tab was renamed or removed): nothing is written."""


class ChangeFailed(ValueError):
    """The connector could not read or write. `reconnect` and `service` are set when the account has to sign in again (the page offers Reconnect)."""

    def __init__(
        self, message: str, reconnect: str | None = None, service: str | None = None
    ) -> None:
        super().__init__(message)
        self.reconnect = reconnect
        self.service = service


class ChangeBackend(Protocol):
    tool: str  # the tool whose permission gates the write

    def check(self, change: Change) -> None:
        """Raise ChangeFailed when the account can no longer do this (disconnected, the permission removed)."""
        ...

    def current(self, change: Change) -> list[Value]:
        """Each cell's value now, read as the record's `before` was. Raise ChangeStale when the target itself changed shape."""
        ...

    def shown(self, change: Change) -> list[str]:
        """Each cell as a person sees it now."""
        ...

    def apply(self, change: Change) -> int:
        """Write every cell. Returns how many cells Google says it wrote. Never retries."""
        ...

    def holds_new(self, change: Change) -> list[str]:
        """After a write that did not end cleanly: the A1 addresses that now hold the new value (best effort, [] when it cannot tell)."""
        ...


@dataclass
class State:
    status: str = "waiting"
    now_shown: dict[str, str] = field(
        default_factory=dict
    )  # stale: what the cells hold now
    error: str = ""
    reconnect: dict[str, str] | None = None
    written_at: int | None = None
    undo_id: str = (
        ""  # the undo change that is waiting for this one, or the one that undid it
    )


@dataclass
class Entry:
    change: Change
    state: State = field(default_factory=State)
    lock: threading.Lock = field(default_factory=threading.Lock)
    born: float = 0.0  # on the book's monotonic clock: expiry and forgetting use it, so setting the wall clock back revives nothing
    deadline: float = 0.0


class ChangeBook:
    def __init__(
        self,
        backends: Mapping[str, ChangeBackend],
        setting: Callable[[str, str], str] | None = None,
        clock: Callable[[], float] | None = None,
    ) -> None:
        """`backends` by connector id. `setting(connector, tool)` is the permission now ("blocked", "ask"); without it nothing is blocked."""
        self.backends = dict(backends)
        self.setting = setting
        # `clock` is for tests: one fake clock replaces both. Real use: the wall clock only for what is shown, the monotonic one for every deadline.
        self.clock = clock or time.time
        self.mono = clock or time.monotonic
        self._lock = threading.Lock()
        self._entries: dict[str, Entry] = {}
        self._minute: dict[
            str, deque[tuple[float, int]]
        ] = {}  # conversation -> (time, cells prepared)
        self._undoable: dict[
            str, deque[str]
        ] = {}  # conversation -> the last writes that can be undone, oldest first

    # ---- preparing ------------------------------------------------------------------------------------

    def room(self, conversation: str, cells: int) -> None:
        """Raise ChangeError before anything is read when this chat may not prepare `cells` more cells now."""
        with self._lock:
            self._room(conversation, cells)

    def _room(self, conversation: str, cells: int) -> None:
        now = self.mono()
        waiting = [
            e
            for e in self._entries.values()
            if e.state.status == "waiting" and now < e.deadline
        ]
        if (
            sum(1 for e in waiting if e.change.conversation == conversation)
            >= WAITING_PER_CHAT
        ):
            raise ChangeError(
                f"{WAITING_PER_CHAT} changes are waiting for the person's approval. Wait for them."
            )
        if len(waiting) >= WAITING_IN_STORE:
            raise ChangeError(
                "Too many changes are waiting for approval in Margin. Wait for the person to deal with them."
            )
        recent = self._minute.setdefault(conversation, deque())
        while recent and recent[0][0] <= now - 60:
            recent.popleft()
        if sum(n for _, n in recent) + cells > CELLS_PER_MINUTE:
            raise ChangeError(
                f"This chat has already prepared {CELLS_PER_MINUTE} cells for approval in the last minute. Wait a minute."
            )

    def new_id(self) -> str:
        return "c-" + secrets.token_hex(6)

    def add(self, change: Change, counted: bool = True) -> None:
        """Keep a prepared change. `counted`: it counts toward the chat's cells per minute (an undo does not)."""
        try:
            change.digest()  # a value that cannot be signed exactly (a broken character) is refused now, not when the person approves
        except ValueError:
            raise ChangeError(
                "A value contains a character that cannot be written exactly (a broken character). Nothing was prepared. Use plain text."
            ) from None
        with self._lock:
            self._room(change.conversation, len(change.cells) if counted else 0)
            self._forget_old()
            born = self.mono()
            self._entries[change.id] = Entry(
                change, born=born, deadline=born + (change.expires - change.created)
            )
            if counted:
                self._minute.setdefault(change.conversation, deque()).append(
                    (born, len(change.cells))
                )
        sourcelog.write(
            "tools",
            "change.prepared" if change.kind == WRITE else "change.undo_prepared",
            id=change.id,
            connector=change.connector,
            account=change.account,
            cells=len(change.cells),
        )

    def _forget_old(self) -> None:
        """Caller holds the lock. Spent records nothing can undo are dropped after a while (they hold cell contents)."""
        keep = {i for ids in self._undoable.values() for i in ids}
        now = self.mono()
        for key in [
            k
            for k, e in self._entries.items()
            if k not in keep
            and e.state.status != "waiting"
            and now - e.born > KEEP_SECONDS
        ]:
            del self._entries[key]

    # ---- reading --------------------------------------------------------------------------------------

    def _entry(self, change_id: object) -> Entry:
        with self._lock:
            entry = self._entries.get(change_id) if isinstance(change_id, str) else None
        if entry is None:
            raise ChangeError(
                "This request is gone. Margin forgets waiting changes when it restarts. Ask again.",
                404,
            )
        return entry

    def _expire(self, entry: Entry) -> None:
        """Caller holds the entry's lock."""
        if entry.state.status == "waiting" and self.mono() >= entry.deadline:
            entry.state.status = "expired"
            sourcelog.write(
                "tools",
                "change.expired",
                id=entry.change.id,
                connector=entry.change.connector,
            )

    def get(self, change_id: object, conversation: object = None) -> dict:
        """The record and its state, for the card and for the desktop app's dialog. A card names its chat: another chat's change is "no such change"."""
        entry = self._entry(change_id)
        with entry.lock:
            self._belongs(entry, conversation)
            self._expire(entry)
            return self._json(entry)

    def _json(self, entry: Entry) -> dict:
        s = entry.state
        with self._lock:
            undoable = entry.change.id in self._undoable.get(
                entry.change.conversation, ()
            )
        return {
            **entry.change.to_json(),
            "state": s.status,
            "nowShown": dict(s.now_shown),
            "error": s.error,
            "reconnect": s.reconnect,
            "writtenAt": s.written_at,
            "undoId": s.undo_id,
            "canUndo": s.status == "written"
            and entry.change.kind == WRITE
            and undoable
            and not s.undo_id,
        }

    # ---- deciding -------------------------------------------------------------------------------------

    @staticmethod
    def _belongs(entry: Entry, conversation: object) -> None:
        """A card denies or undoes only its own chat's change. `None` skips the check (the store's own code); the page always names its chat.
        Another chat's id gets the same answer as an id that does not exist."""
        if conversation is not None and entry.change.conversation != conversation:
            raise ChangeError("There is no such change.", 404)

    def deny(self, change_id: object, conversation: object = None) -> dict:
        entry = self._entry(change_id)
        with entry.lock:
            self._belongs(entry, conversation)
            self._expire(entry)
            if entry.state.status != "waiting":
                raise ChangeError("This change was already handled.", 409)
            entry.state.status = "denied"
            sourcelog.write(
                "tools",
                "change.denied",
                id=entry.change.id,
                connector=entry.change.connector,
            )
            return self._json(entry)

    def approve(
        self,
        change_id: object,
        digest: object,
        signature: object,
        verify: Callable[[str, str, object], bool],
    ) -> dict:
        """Steps 1 to 7 of the module note. Raises ChangeError when the request itself is refused (nothing was spent); otherwise returns the
        record with its new state (written, stale, expired or failed)."""
        entry = self._entry(change_id)
        with entry.lock:
            change = entry.change
            if not isinstance(digest, str) or not verify(change.id, digest, signature):
                raise ChangeError(
                    "That approval is not valid. Nothing was written.", 403
                )
            if not hmac.compare_digest(digest.encode(), change.digest().encode()):
                raise ChangeError(
                    "That approval was not made for this change. Nothing was written.",
                    400,
                )
            if entry.state.status != "waiting":
                raise ChangeError("This change was already handled.", 409)
            sourcelog.write(
                "tools", "change.approved", id=change.id, connector=change.connector
            )
            if self.mono() >= entry.deadline:
                self._expire(entry)
                entry.state.error = (
                    "This request expired. Nothing was written. Ask again."
                )
                return self._json(entry)
            self._run(entry)
            return self._json(entry)

    def _run(self, entry: Entry) -> None:
        """Steps 4 to 7. The entry is spent when this returns."""
        change, state = entry.change, entry.state
        backend = self.backends.get(change.connector)
        if backend is None:
            return self._fail(entry, "Margin cannot write this kind of change.")
        if (
            self.setting is not None
            and self.setting(change.connector, backend.tool) == "blocked"
        ):
            return self._fail(
                entry,
                "This kind of change is blocked in Connectors now. Nothing was written. Unblock it there to try again.",
            )
        try:
            backend.check(change)
            now = backend.current(change)
        except ChangeStale as error:
            return self._stale(entry, str(error), {})
        except ChangeFailed as error:
            return self._fail(entry, str(error), error)
        changed = [
            c.a1
            for c, v in zip(change.cells, now, strict=True)
            if not same_value(c.before, v)
        ]
        if changed:
            try:
                shown = dict(
                    zip(
                        (c.a1 for c in change.cells), backend.shown(change), strict=True
                    )
                )
            except (ChangeFailed, ChangeStale):
                shown = {}
            return self._stale(
                entry,
                "Changed since you looked: nothing was written.",
                {a: shown.get(a, "") for a in changed},
                len(changed),
            )
        began = time.monotonic()
        try:
            wrote = backend.apply(change)
        except ChangeFailed as error:
            holds = backend.holds_new(change)
            note = (
                f" These cells already hold the new value: {', '.join(holds)}."
                if holds
                else ""
            )
            sourcelog.write(
                "tools",
                "change.failed",
                id=change.id,
                connector=change.connector,
                written=len(holds),
            )
            state.status, state.error = "failed", f"{error}{note}"
            if error.reconnect:
                state.reconnect = {
                    "account": error.reconnect,
                    "service": error.service or "",
                }
            return
        if wrote != len(change.cells):
            holds = backend.holds_new(change)
            sourcelog.write(
                "tools",
                "change.failed",
                id=change.id,
                connector=change.connector,
                written=len(holds),
            )
            state.status = "failed"
            state.error = (
                f"Google said it wrote {wrote} of {len(change.cells)} cells. "
                + (
                    f"These cells hold the new value: {', '.join(holds)}."
                    if holds
                    else "Check the sheet."
                )
            )
            return
        state.status, state.written_at = "written", int(self.clock())
        sourcelog.write(
            "tools",
            "change.written",
            id=change.id,
            connector=change.connector,
            cells=len(change.cells),
            seconds=round(time.monotonic() - began, 2),
        )
        self._after_written(entry)

    def _fail(self, entry: Entry, text: str, error: ChangeFailed | None = None) -> None:
        entry.state.status, entry.state.error = "failed", text
        if error is not None and error.reconnect:
            entry.state.reconnect = {
                "account": error.reconnect,
                "service": error.service or "",
            }
        sourcelog.write(
            "tools",
            "change.failed",
            id=entry.change.id,
            connector=entry.change.connector,
            written=0,
        )

    def _stale(
        self, entry: Entry, text: str, shown: dict[str, str], count: int = 0
    ) -> None:
        entry.state.status, entry.state.error, entry.state.now_shown = (
            "stale",
            text,
            shown,
        )
        sourcelog.write(
            "tools",
            "change.stale",
            id=entry.change.id,
            connector=entry.change.connector,
            changed=count,
        )

    def _after_written(self, entry: Entry) -> None:
        """A write can be undone (the newest 20 per chat); a written undo marks the change it undid. Caller holds the entry's lock."""
        change = entry.change
        if change.kind == WRITE:
            with self._lock:
                kept = self._undoable.setdefault(change.conversation, deque())
                kept.append(change.id)
                while len(kept) > UNDO_KEPT:
                    kept.popleft()
        else:
            with self._lock:
                original = self._entries.get(change.undo_of)
                kept = self._undoable.get(change.conversation, deque())
                if change.undo_of in kept:
                    kept.remove(change.undo_of)
            if original is not None:
                with original.lock:  # the undo's own lock is held: the order is always undo, then the one it undoes (undo() below never holds the original while it takes the undo's lock)
                    original.state.status, original.state.undo_id = "undone", change.id

    # ---- undo -----------------------------------------------------------------------------------------

    def undo(self, change_id: object, conversation: object = None) -> dict:
        """Prepare the change that puts a written change's old values back. It is a new change: it still needs approval."""
        entry = self._entry(change_id)
        with entry.lock:
            self._belongs(entry, conversation)
            original = entry.change
            with self._lock:
                kept = original.id in self._undoable.get(original.conversation, ())
            if original.kind != WRITE or entry.state.status != "written" or not kept:
                raise ChangeError(
                    "That change can no longer be undone here. Margin keeps the last 20 changes of a chat, and forgets them when it restarts.",
                    409,
                )
            earlier = entry.state.undo_id
        if earlier and self.get(earlier)["state"] == "waiting":
            return self.get(
                earlier
            )  # the same undo is still waiting for a yes: no second one
        now = int(self.clock())
        cells = tuple(
            Cell(c.a1, c.after, display_value(c.after), c.before)
            for c in original.cells
        )  # the undo's "before" is what Margin wrote
        made = Change(
            self.new_id(),
            original.connector,
            original.conversation,
            original.account,
            original.target,
            cells,
            "RAW",
            now,
            now + WAIT_SECONDS,
            UNDO,
            original.id,
        )
        self.add(made, counted=False)
        with entry.lock:
            entry.state.undo_id = made.id
        return self.get(made.id)


__all__ = [
    "ChangeBackend",
    "ChangeBook",
    "ChangeError",
    "ChangeFailed",
    "ChangeStale",
    "Target",
    "UNDO",
    "WRITE",
]
