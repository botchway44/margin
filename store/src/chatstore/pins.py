"""Pins (docs/plans/pins.md): the facts a chat keeps word for word, whatever happens to it. ONE store per chat, `pins.jsonl` in the chat folder, and this
module is its only writer (the model's file tools are refused on it: jobguard.py).

    read    the active pins, the older pins, the counts, and (the first time a chat is opened) the one-time move of the old `pinnedFacts` field
    add     a hand pin, or an automatic one (P4, P7 call this); de-duplicates, supersedes a pin with the same key, makes room under the caps
    remove  takes a pin out of the list (kept as history, so Undo works; an undone automatic pin is never offered again)
    undo    puts a removed or older pin back
    edit    changes the words of one active pin (P5, from the pin's page); the pin is then `edited`, so the caps never move it

The caps (limits.py): 30 places, 500 characters each, 6,000 in all; automatic pins at most 15 places and 3,000 characters. When an automatic pin
needs room, the OLDEST UNEDITED AUTOMATIC pin moves to `pins.older.jsonl`; a hand pin is never moved and nothing is deleted silently. If nothing can
move, the new pin is refused with plain words (PinsFull).

The migration (lazy, once per chat, on first open): the conversation's `pinnedFacts` become hand pins in their order, byte for byte, in the SAME write
that records "moved" (so a crash leaves no file, and the next open does it again). The old field is only read, never changed. A pin text already present is
not added twice, so a lost marker never doubles a pin.

The prompt block and the `pinDelta` note are built in the app (ui/.../utils/pins-block.ts, services/pins.service.ts): the app reads `GET /api/pins` and holds the block. The automatic rules are autopins.py (P4: they call `add` with kind auto; this module is still the only writer). Not here yet (later slices): the model observer (P7), promote (P8).
"""

from __future__ import annotations

import os
import fcntl
import re
import threading
import time
import unicodedata
from collections.abc import Callable, Iterator
from contextlib import contextmanager

from . import sourcelog
from .chatdirs import ChatDirs, check_id
from .limits import (PIN_AUTO_MAX, PIN_AUTO_PER_REPLY, PIN_AUTO_TEXT_CHARS, PIN_AUTO_TOTAL_CHARS, PIN_HISTORY_KEEP, PIN_KEY_CHARS, PIN_MAX, PIN_OLDER_MAX, PIN_QUOTE_CHARS,
                     PIN_RECORD_TEXT_CHARS, PIN_TEXT_CHARS, PIN_TOOL_CHARS, PIN_TOTAL_CHARS)
from . import pin_marks
from .autopin_rules import key_of
from .pin_marks import fold_words
from .pins_file import (FROMS, KINDS, ORIGINS, PIN_ID, Loaded, PinsUnreadable, clean_ref, has_control, optional_text, public, read_file, set_aside, write_file)
from .tree_facts import Fact, norm, verify

SOURCE_FROM = {"user": "you", "assistant": "assistant", "tool": "tool"}  # what tree_facts.source_of finds -> a pin's `from`
Legacy = Callable[[str], object]  # a chat's old `pinnedFacts` value (None when the chat has no record yet); may raise when the record cannot be read now
__all__ = ["BadPin", "NoSuchPin", "PinStore", "PinsFull", "PinsUnreadable", "fold_words", "verify_auto"]


class BadPin(ValueError):
    """The request is not a pin (plain words, shown to the person)."""


class NoSuchPin(LookupError):
    pass


class PinsFull(RuntimeError):
    """No place for the pin and nothing may be moved to make one (plain words)."""


def _same(text: str) -> str:
    """The comparison form of a pin's words: one Unicode form, spacing folded, case folded (`café` typed two ways is one pin)."""
    return unicodedata.normalize("NFC", norm(text)).casefold()


def _idnum(pin: dict) -> int:
    return int(pin["id"][1:])


def _order(pin: dict) -> tuple[int, int]:
    return (pin["t"], _idnum(pin))


class _State:
    """One chat's pins in memory for one operation: written back whole at the end, or not at all."""

    def __init__(self, main: Loaded, older: Loaded) -> None:
        self.pins = list(main.pins)
        ids = {p["id"] for p in self.pins}
        self.older = [p for p in older.pins if p["id"] not in ids]  # a pin in both files (a crash between two writes) counts once, as active
        self.meta = main.meta
        self.dirty = main.damaged or older.damaged or len(self.older) != len(older.pins)
        self.moved_in = False
        meta = main.meta or {}
        self.blocked: list[dict] = list(meta["blocked"]) if "blocked" in meta else [pin_marks.make_mark(p["text"], p["key"], p["quote"]) for p in self.pins if p["status"] == "removed" and p["kind"] == "auto"]  # a file from before tombstones: its undone pins are the first ones
        self.spent: dict[str, int] = dict(meta.get("spent", {}))

    def is_blocked(self, text: str, key: str | None, quote: str | None = None) -> bool:
        return any(pin_marks.matches(m, text, key, quote) for m in self.blocked)

    def active(self) -> list[dict]:
        return [p for p in self.pins if p["status"] == "active"]

    def find(self, pid: str) -> dict | None:
        return next((p for p in [*self.pins, *self.older] if p["id"] == pid), None)

    def next_id(self) -> str:
        used = [_idnum(p) for p in [*self.pins, *self.older]]
        n = max([self.meta["next"] if self.meta else 1, *(u + 1 for u in used)])
        if self.meta:
            self.meta["next"] = n + 1
        return f"p{n}"


class PinStore:
    def __init__(self, dirs: ChatDirs, legacy: Legacy) -> None:
        self.dirs = dirs
        self.legacy = legacy
        self._locks: dict[str, threading.Lock] = {}
        self._guard = threading.Lock()

    # ---- the files

    @contextmanager
    def _locked(self, conv: str, create: bool) -> Iterator[None]:
        """One writer at a time: a lock for this process's threads, and an flock on the chat's folder so a second store object (or process) on the same
        folder waits too. A read of a chat with no folder takes only the first (nothing is written unless the old pins must be moved in)."""
        with self._guard:
            thread_lock = self._locks.setdefault(conv, threading.Lock())
        with thread_lock:
            folder = self._folder(conv, create)
            fd = os.open(folder, os.O_RDONLY | os.O_DIRECTORY | os.O_NOFOLLOW) if folder.is_dir() else None
            try:
                if fd is not None:
                    fcntl.flock(fd, fcntl.LOCK_EX)
                yield
            finally:
                if fd is not None:
                    os.close(fd)  # closing releases the flock

    def _folder(self, conv: str, create: bool):
        """The chat's folder: a real folder inside the data folder (never a link). It is made only when `create` (a write), never by a read."""
        folder = self.dirs.chat(conv)
        root = self.dirs.root.resolve()
        if os.path.lexists(folder):
            real = folder.resolve()
            if folder.is_symlink() or not folder.is_dir() or root not in real.parents:
                raise PinsUnreadable("this chat's folder is not a normal folder, so its pins were left alone")
        elif create:
            folder.mkdir(parents=True, exist_ok=True)
            if folder.is_symlink() or root not in folder.resolve().parents:
                raise PinsUnreadable("this chat's folder is not a normal folder, so its pins were left alone")
        return folder

    def _load(self, conv: str) -> _State:
        main_path, older_path = self.dirs.pins_file(conv), self.dirs.pins_older_file(conv)
        loaded: list[Loaded] = []
        for path in (main_path, older_path):
            got = read_file(path)
            if got is not None and got.damaged:
                aside = set_aside(path)
                sourcelog.write("pins", "file.damaged", conv=conv, kept=len(got.pins), aside=aside.name)
            loaded.append(got or Loaded())
        return _State(loaded[0], loaded[1])

    def _migrate(self, conv: str, state: _State, writing: bool) -> None:
        """Move the old `pinnedFacts` in (in memory; the caller writes). Never twice, never partly, never over a pin already there."""
        if state.meta is not None and state.meta["migrated"]:
            return
        try:
            old = self.legacy(conv)
        except Exception as error:  # the chat database is another subsystem: any failure there means "not now", never "no old pins"
            sourcelog.write("pins", "migrate.postponed", conv=conv, error=type(error).__name__)
            if writing:
                raise PinsUnreadable("the old pins could not be read yet, so nothing was changed. Try again in a moment.") from error
            return
        if old is None:
            return  # no record of this chat yet: nothing to move, and not marked, so a later open looks again
        strings = [t for t in old if isinstance(t, str) and t.strip()] if isinstance(old, list) else []
        texts = [t for t in strings if len(t) <= PIN_RECORD_TEXT_CHARS and not has_control(t)]
        skipped = len(strings) - len(texts)  # one that cannot be kept as a pin (too long, a control or invisible character) is left in the old field, never a reason to block the chat
        if skipped:
            sourcelog.write("pins", "migrate.skipped", conv=conv, skipped=skipped, kept=len(texts))
        now = int(time.time() * 1000)
        have = {p["text"] for p in [*state.pins, *state.older]}
        state.meta = {"rec": "meta", "v": 1, "migrated": True, "count": len(texts), "skipped": skipped, "next": state.meta["next"] if state.meta else 1}
        fresh: list[dict] = []
        for text in texts:
            if text in have:
                continue
            have.add(text)
            fresh.append({"rec": "pin", "id": state.next_id(), "t": now, "status": "active", "kind": "hand", "origin": "hand", "from": "you", "tool": None, "text": text,
                          "quote": None, "ref": None, "key": None, "supersedes": None, "supersededBy": None, "edited": False, "legacy": True})
        state.pins = [*fresh, *state.pins]
        state.dirty = state.moved_in = True

    def _save(self, conv: str, state: _State) -> None:
        """Older file first, then the main one: a crash between them leaves a pin in both (read as active once), never in neither."""
        meta = state.meta or {"rec": "meta", "v": 1, "migrated": False, "count": 0, "skipped": 0, "next": 1}
        meta["next"] = max(meta["next"], *(_idnum(p) + 1 for p in [*state.pins, *state.older]), 1)
        self._folder(conv, True)
        newer_active = {p["supersedes"] for p in state.pins if p["status"] == "active" and p["supersedes"]}  # a replaced pin whose newer pin is live is kept: removing the newer one brings it back
        history = sorted((p for p in state.pins if p["status"] in ("removed", "superseded") and p["id"] not in newer_active), key=_order)
        drop = {p["id"] for p in history[: max(len(history) - PIN_HISTORY_KEEP, 0)]}
        kept = [p for p in state.pins if p["id"] not in drop]
        if state.older:
            write_file(self.dirs.pins_older_file(conv), {"rec": "meta", "v": 1, "migrated": True, "count": 0, "skipped": 0, "next": meta["next"]}, state.older)
        elif os.path.lexists(self.dirs.pins_older_file(conv)):
            write_file(self.dirs.pins_older_file(conv), {"rec": "meta", "v": 1, "migrated": True, "count": 0, "skipped": 0, "next": meta["next"]}, [])
        meta["blocked"] = state.blocked
        if state.spent:
            meta["spent"] = state.spent
        else:
            meta.pop("spent", None)
        write_file(self.dirs.pins_file(conv), meta, kept)
        state.pins, state.meta, state.dirty = kept, meta, False

    def _open(self, conv: object, writing: bool) -> tuple[str, _State]:
        conv = check_id(conv)
        state = self._load(conv)
        self._migrate(conv, state, writing)
        return conv, state

    # ---- what the routes call

    def read(self, conv: object) -> dict:
        conv = check_id(conv)
        with self._locked(conv, create=False):
            conv, state = self._open(conv, writing=False)
            if state.dirty:
                self._save(conv, state)
            return self._view(state)

    def add(self, conv: object, raw: object, *, reply: str | None = None, correction: bool = False) -> dict:
        """Add one pin. `reply` is the turn an automatic pin is made for (its budget is saved with the pins); `correction` says the person is correcting the
        topic, so an undo tombstone on that topic does not stop the new value."""
        conv = check_id(conv)
        spec = _check_new(raw)
        with self._locked(conv, create=True):
            conv, state = self._open(conv, writing=True)
            result = self._add(state, spec, correction)
            if result["outcome"] == "added" and spec["kind"] == "auto" and reply:
                pin_marks.count_spent(state.spent, reply[: pin_marks.REPLY_CHARS])
                state.dirty = True
            if result["outcome"] == "added" or state.dirty:
                self._save(conv, state)
                sourcelog.write("pins", "pin.add", conv=conv, kind=spec["kind"], origin=spec["origin"], outcome=result["outcome"], moved=len(result["movedToOlder"]), superseded=len(result["supersededIds"]))
            return {**result, "pins": self._view(state)}

    def remove(self, conv: object, pid: object) -> dict:
        return self._change(conv, pid, "remove")

    def undo(self, conv: object, pid: object) -> dict:
        return self._change(conv, pid, "undo")

    def edit(self, conv: object, pid: object, text: object) -> dict:
        """Change the words of one ACTIVE pin (P5). The same checks as a new pin's words; never the words of another active pin; the totals stay inside the caps.
        The pin keeps its id, time, source, quote and link back, and is marked `edited` (the caps never move an edited pin). The same words again change nothing."""
        conv = check_id(conv)
        if not isinstance(pid, str) or not PIN_ID.fullmatch(pid):
            raise BadPin("That is not a pin.")
        words = _check_words(text, PIN_TEXT_CHARS)
        with self._locked(conv, create=True):
            conv, state = self._open(conv, writing=True)
            pin = state.find(pid)
            if pin is None:
                raise NoSuchPin("That pin is not in this chat.")
            if pin["status"] != "active":
                raise BadPin("Only a pin in the list can be edited. Put it back first.")
            if words == pin["text"]:
                return {"outcome": "unchanged", "pin": public(pin), "pins": self._view(state)}
            if any(p["id"] != pid and _same(p["text"]) == _same(words) for p in state.active()):
                raise BadPin("Another pin already says that.")
            others = [p for p in state.active() if p["id"] != pid]
            if sum(len(p["text"]) for p in others) + len(words) > PIN_TOTAL_CHARS:
                raise PinsFull(f"Pins may hold {PIN_TOTAL_CHARS:,} characters in all. Shorten this pin or unpin another.")
            if pin["kind"] == "auto" and sum(len(p["text"]) for p in others if p["kind"] == "auto") + len(words) > PIN_AUTO_TOTAL_CHARS:
                raise PinsFull(f"Pins Margin made may hold {PIN_AUTO_TOTAL_CHARS:,} characters in all. Shorten this pin or unpin another.")
            pin["text"], pin["edited"] = words, True
            self._save(conv, state)
            sourcelog.write("pins", "pin.edit", conv=conv, kind=pin["kind"], chars=len(words))
            return {"outcome": "edited", "pin": public(pin), "pins": self._view(state)}

    def copy(self, source: object, target: object) -> dict:
        """A fork starts with the source chat's ACTIVE pins, as hand pins (never automatic, so the caps' moving rules do not touch them), within the same limits
        (a pin that does not fit stops the copy with PinsFull; the ones copied so far stay). Copying twice adds nothing twice (the same words are one pin)."""
        source, target = check_id(source), check_id(target)
        if source == target:
            raise BadPin("A chat cannot copy its own pins.")
        wanted = self.read(source)["pins"]
        view = self.read(target)
        for p in wanted:
            spec = {"text": p["text"], "kind": "hand", "origin": "hand", "from": p["from"], "tool": p["tool"], "quote": p["quote"], "ref": p["ref"], "key": p["key"]}
            view = self.add(target, spec)["pins"]
        return {"pins": view}

    def suppressed(self, conv: object, text: str, key: str | None) -> bool:
        """Did the person undo an automatic pin with these words (or this key) before? The rules (P4) never offer it again. Note for P4: undoing a pin
        suppresses its KEY too, so every later automatic pin on the same topic is silenced, not only the same words."""
        conv = check_id(conv)
        with self._locked(conv, create=False):
            _, state = self._open(conv, writing=False)
        return state.is_blocked(text, key)

    def spent_for(self, conv: object, reply: str) -> int:
        """How many automatic pins have been made for this reply (saved with the pins: a restart, an Undo and a regenerated reply do not reset it)."""
        conv = check_id(conv)
        with self._locked(conv, create=False):
            _, state = self._open(conv, writing=False)
        return state.spent.get(reply[: pin_marks.REPLY_CHARS], 0)

    def blocked_keys(self, conv: object) -> set[str]:
        """The topic keys the person undid an automatic pin for in this chat (tombstones that still stand)."""
        conv = check_id(conv)
        with self._locked(conv, create=False):
            _, state = self._open(conv, writing=False)
        return {m["key"] for m in state.blocked if m["key"]}

    def undone_for(self, conv: object, msg: str) -> int:
        """How many automatic pins made from this message of the person the person has undone (a restart forgets the memory, this does not)."""
        conv = check_id(conv)
        with self._locked(conv, create=False):
            _, state = self._open(conv, writing=False)
        return sum(1 for p in state.pins if p["status"] == "removed" and p["kind"] == "auto" and (p["ref"] or {}).get("msg") == msg)

    # ---- the rules

    @staticmethod
    def _view(state: _State) -> dict:
        active, older = sorted(state.active(), key=_order), sorted(state.older, key=_order)
        auto = [p for p in active if p["kind"] == "auto"]
        counts = {"active": len(active), "max": PIN_MAX, "auto": len(auto), "autoMax": PIN_AUTO_MAX, "chars": sum(len(p["text"]) for p in active), "charsMax": PIN_TOTAL_CHARS,
                  "autoCharsMax": PIN_AUTO_TOTAL_CHARS, "autoPerReply": PIN_AUTO_PER_REPLY, "older": len(older)}
        migrated = {"from": "pinnedFacts", "count": state.meta["count"], "skipped": state.meta["skipped"]} if state.meta and state.meta["migrated"] else None
        return {"pins": [public(p) for p in active], "older": [public(p) for p in older], "counts": counts, "migrated": migrated}

    def _add(self, state: _State, spec: dict, correction: bool = False) -> dict:
        auto, text, key = spec["kind"] == "auto", spec["text"], spec["key"]
        same = next((p for p in state.active() if _same(p["text"]) == _same(text)), None)
        base = {"movedToOlder": [], "supersededIds": [], "differsFrom": None}
        if same is not None:
            return {**base, "outcome": "duplicate", "pin": public(same)}
        blocked, lift_key = pin_marks.verdict(state.blocked, text, key, spec["quote"], correction) if auto else (False, False)
        if blocked:
            return {**base, "outcome": "undone-before", "pin": None}
        old = [p for p in state.active() if key and p["key"] and _same(p["key"]) == _same(key)]
        differs = next((p["id"] for p in old if auto and p["kind"] == "hand"), None)  # an automatic pin never replaces the person's own
        old = [p for p in old if not (auto and p["kind"] == "hand")]
        pin = {"rec": "pin", "id": state.next_id(), "t": int(time.time() * 1000), "status": "active", "kind": spec["kind"], "origin": spec["origin"], "from": spec["from"],
               "tool": spec["tool"], "text": text, "quote": spec["quote"], "ref": spec["ref"], "key": key, "supersedes": old[0]["id"] if old else None, "supersededBy": None,
               "edited": False, "legacy": False}
        for p in old:
            p["status"], p["supersededBy"] = "superseded", pin["id"]
        moved = _make_room(state, spec["kind"], len(text), None)  # may refuse (PinsFull): nothing above has changed what is saved, and the tombstones are lifted only after it
        if not auto:
            state.dirty = pin_marks.lift(state.blocked, text, key) | pin_marks.lift(state.blocked, text, key_of(text), key_only=True) | state.dirty  # pinned by hand: the person wants it
        elif lift_key:
            state.dirty = pin_marks.lift(state.blocked, text, key, key_only=True) | state.dirty  # a new value said for that topic: the tombstone has done its work
        state.pins.append(pin)
        return {"outcome": "added", "pin": public(pin), "movedToOlder": moved, "supersededIds": [p["id"] for p in old], "differsFrom": differs}

    def _change(self, conv: object, pid: object, action: str) -> dict:
        conv = check_id(conv)
        if not isinstance(pid, str) or not PIN_ID.fullmatch(pid):
            raise BadPin("That is not a pin.")
        with self._locked(conv, create=True):
            conv, state = self._open(conv, writing=True)
            pin = state.find(pid)
            if pin is None:
                raise NoSuchPin("That pin is not in this chat.")
            moved: list[str] = []
            if action == "remove":
                moved = self._remove(state, pin)
            else:
                moved = self._restore(state, pin)
            self._save(conv, state)
            sourcelog.write("pins", f"pin.{action}", conv=conv, status=pin["status"], moved=len(moved))
            return {"outcome": action, "pin": public(pin), "movedToOlder": moved, "pins": self._view(state)}

    @staticmethod
    def _remove(state: _State, pin: dict) -> list[str]:
        if pin["status"] in ("removed", "superseded"):
            return []  # already history: removing twice is harmless
        if pin["status"] == "older":
            state.older = [p for p in state.older if p["id"] != pin["id"]]
            state.pins.append(pin)
        pin["status"] = "removed"
        if pin["kind"] == "auto":
            pin_marks.add_mark(state.blocked, pin_marks.make_mark(pin["text"], pin["key"], pin["quote"]))  # kept even when the history is tidied away
            state.dirty = True
        before = state.find(pin["supersedes"]) if pin["supersedes"] else None
        if before is None or before["status"] != "superseded" or before["supersededBy"] != pin["id"]:
            return []
        try:
            moved = _make_room(state, before["kind"], len(before["text"]), before["id"])  # the replaced pin comes back only where the caps allow it
        except PinsFull:
            return []  # it stays in history; the person can still unpin something and add it again
        before["status"], before["supersededBy"] = "active", None
        return moved

    @staticmethod
    def _restore(state: _State, pin: dict) -> list[str]:
        if pin["status"] == "active":
            return []
        if pin["status"] == "superseded":
            raise BadPin("That pin was replaced by a newer one. Remove the newer pin to bring it back.")
        if pin_marks.lift(state.blocked, pin["text"], pin["key"], pin["quote"]):
            state.dirty = True  # put back by the person: it may be said again
        before = state.find(pin["supersedes"]) if pin["supersedes"] else None
        if before is not None and before["status"] == "active":
            before["status"], before["supersededBy"] = "superseded", pin["id"]  # first: it gives its place back (a failed restore saves nothing)
        moved = _make_room(state, pin["kind"], len(pin["text"]), pin["id"])
        if pin["status"] == "older":
            state.older = [p for p in state.older if p["id"] != pin["id"]]
            state.pins.append(pin)
        pin["status"] = "active"
        return moved


def _make_room(state: _State, kind: str, size: int, skip: str | None) -> list[str]:
    """Move the oldest unedited AUTOMATIC pins to the older list until a pin of this kind and size fits. Hand and edited pins never move.
    Raises PinsFull (and moves nothing: the caller does not save) when nothing can move."""
    moved: list[str] = []

    def over() -> bool:
        active = [p for p in state.active() if p["id"] != skip]
        auto = [p for p in active if p["kind"] == "auto"]
        total_over = len(active) + 1 > PIN_MAX or sum(len(p["text"]) for p in active) + size > PIN_TOTAL_CHARS
        return total_over or (kind == "auto" and (len(auto) + 1 > PIN_AUTO_MAX or sum(len(p["text"]) for p in auto) + size > PIN_AUTO_TOTAL_CHARS))

    while over():
        victims = sorted((p for p in state.active() if p["kind"] == "auto" and not p["edited"] and p["id"] != skip), key=_order)
        if not victims:
            raise PinsFull(f"Pins are full ({len(state.active())} of {PIN_MAX}). Unpin one to make room.")
        if len(state.older) >= PIN_OLDER_MAX:
            raise PinsFull("The older pins are full. Remove some of them to make room.")
        victim = victims[0]
        state.pins.remove(victim)
        victim["status"] = "older"
        state.older.append(victim)
        moved.append(victim["id"])
    return moved


def _check_words(raw: object, limit: int) -> str:
    """The words of a pin, checked at the edge: text, folded spacing, not empty, no control or invisible characters, not over `limit`."""
    if not isinstance(raw, str):
        raise BadPin("Say what to pin.")
    text = norm(raw)
    if not text:
        raise BadPin("Say what to pin.")
    if has_control(text):
        raise BadPin("That text has characters that cannot be pinned.")
    if len(text) > limit:
        raise BadPin(f"Too long to pin ({len(text)} characters, the most is {limit}).")
    return text


def _check_new(raw: object) -> dict:
    """A request's pin, checked at the edge: every field a known type and size, control characters refused, a page pin only by hand."""
    if not isinstance(raw, dict):
        raise BadPin("Send the pin as an object with its text.")
    text = raw.get("text")
    if not isinstance(text, str):
        raise BadPin("Say what to pin.")
    text = norm(text)
    kind = raw.get("kind", "hand")
    origin = raw.get("origin", "hand" if kind == "hand" else None)
    source = raw.get("from", "you")
    if not text:
        raise BadPin("Say what to pin.")
    if has_control(text):
        raise BadPin("That text has characters that cannot be pinned.")
    if kind not in KINDS or source not in FROMS or origin not in ORIGINS or (kind == "hand") != (origin == "hand"):
        raise BadPin("That is not a kind of pin.")
    limit = PIN_AUTO_TEXT_CHARS if kind == "auto" else PIN_TEXT_CHARS
    if len(text) > limit:
        raise BadPin(f"Too long to pin ({len(text)} characters, the most is {limit}).")
    quote, tool, key = optional_text(raw.get("quote"), PIN_QUOTE_CHARS), optional_text(raw.get("tool"), PIN_TOOL_CHARS), optional_text(raw.get("key"), PIN_KEY_CHARS)
    if quote is False or tool is False or key is False:
        raise BadPin("The words, tool or topic of that pin are not usable.")
    ref = None
    if raw.get("ref") is not None:
        ref = clean_ref(raw["ref"])
        if ref is None:
            raise BadPin("The link back to where the pin came from is not usable.")
    if source == "web":
        if kind != "hand":
            raise BadPin("A web page can only be pinned by hand.")
        if not ref or "url" not in ref or "title" not in ref:
            raise BadPin("A pin from a web page needs the page's address and title.")
    return {"text": text, "kind": kind, "origin": origin, "from": source, "tool": tool, "quote": quote, "ref": ref, "key": key.casefold() if isinstance(key, str) else None}


_NEGATIONS = frozenset({"not", "no", "never", "none", "nothing", "nobody", "nowhere", "neither", "nor", "cannot", "without", "avoid", "stop", "dont", "doesnt", "didnt", "wont",
                        "cant", "isnt", "arent", "wasnt", "werent", "shouldnt", "wouldnt", "couldnt", "havent", "hasnt", "hadnt", "mustnt", "ban", "forbid", "forbidden", "except"})
_WORD = re.compile(r"[a-z']+")


def _negations(text: str) -> frozenset[str]:
    """The words that turn a statement around, in one canonical set: "don't" and "do not" are both "not"."""
    found = set()
    for word in _WORD.findall(text.lower().replace("\u2019", "'")):
        bare = word.replace("'", "")
        if bare in _NEGATIONS or word.endswith("n't"):
            found.add("not" if bare.endswith("nt") or bare == "not" or bare in ("cannot", "dont", "wont", "cant") else bare)
    return frozenset(found)


def _source(quote: str, parts: list[tuple[str, str]]) -> str | None:
    """Who said these words: the person if their own part holds them, else the assistant, else a tool. A tool part that merely repeats the person's words,
    even an earlier one, never relabels them (and a tool's words are never taken for the person's)."""
    wanted = norm(quote)
    found = {("assistant" if role == "call" else role) for role, text in parts if wanted in norm(text)}
    return next((role for role in ("user", "assistant", "tool") if role in found), None)


def verify_auto(raw: object, parts: list[tuple[str, str]], whole: str, sources: tuple[str, ...] = ("user", "assistant", "tool")) -> dict | None:
    """The check every automatic pin that is not a verbatim copy must pass (P4's rules and P7's model observer call this): the same test a summary-tree
    fact passes (tree_facts.verify: the quote is at least NODE_QUOTE_MIN_CHARS and really in the transcript, every number of the text is a whole number in the
    quote, most content words are in the quote), AND the text must not turn the quote around (the words that negate, such as never, not, don't, are the same
    set in both: "Never send reports" is refused under "I always want the reports sent"), AND its words must come from one of `sources` (the model observer
    passes ("user",)); the source is found by `_source`, the person's own part first.
    -> {text, quote, from, key} ready for `add` with kind auto (only code inside the store calls add with kind auto; the HTTP route takes hand pins only), or
    None. `key` is the model's own topic when it is short plain text."""
    fact: Fact | None = verify(raw, parts, whole)
    if fact is None or len(fact["text"]) > PIN_AUTO_TEXT_CHARS or len(fact["quote"]) > PIN_QUOTE_CHARS or _negations(fact["text"]) != _negations(fact["quote"]):
        return None
    src = _source(fact["quote"], parts)
    if src is None or src not in sources or src not in SOURCE_FROM:
        return None
    key = raw.get("key") if isinstance(raw, dict) else None
    return {"text": fact["text"], "quote": fact["quote"], "from": SOURCE_FROM[src], "key": key.strip().casefold() if isinstance(key, str) and 0 < len(key.strip()) <= PIN_KEY_CHARS and not has_control(key) else None}
