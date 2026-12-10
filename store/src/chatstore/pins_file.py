"""The pin record and the two files that hold pins (docs/plans/pins.md section 3): `pins.jsonl` (active pins, plus the removed and replaced ones kept
so Undo works) and `pins.older.jsonl` (pins the cap moved out), one JSON line each, written by the store only.

A line is `{"rec": "meta", ...}` (at most one: the counter for new ids and whether the old `pinnedFacts` were moved in) or `{"rec": "pin", ...}`.
Everything read back is checked line by line against the same rules a new pin must pass (`clean_pin`); a line that fails is never trusted and
never silently dropped: the whole original file is set aside as `pins.damaged-<time>.jsonl` and only the good lines go on.

Files are read without following a link and never bigger than PIN_FILE_MAX_BYTES; they are written whole (atomic, 0600, never through a link:
safefile.write_private) and read back to check the bytes before the work counts as done.
"""

from __future__ import annotations

import json
import os
import re
import stat
import time
from dataclasses import dataclass, field
from pathlib import Path

from .limits import (PIN_FILE_MAX_BYTES, PIN_ID_CHARS, PIN_KEY_CHARS, PIN_QUOTE_CHARS, PIN_RECORD_TEXT_CHARS, PIN_TITLE_CHARS, PIN_TOOL_CHARS, PIN_URL_CHARS)
from .pin_marks import clean_marks, clean_spent
from .safefile import write_private

PIN_ID = re.compile(r"p[0-9]{1,9}")
STATUSES = ("active", "removed", "superseded", "older")
KINDS = ("hand", "auto")
ORIGINS = ("hand", "auto-rule", "auto-model", "auto-external")
FROMS = ("you", "assistant", "tool", "run", "web")
LABELS = {"tool": "seen in a tool result", "web": "seen on a web page"}  # what the prompt says about text a program or a page wrote (never an instruction)
REF_TEXT = {"msg": PIN_ID_CHARS, "part": PIN_ID_CHARS, "run": PIN_ID_CHARS, "step": PIN_ID_CHARS, "url": PIN_URL_CHARS, "title": PIN_TITLE_CHARS}
REF_NUMBERS = ("start", "end")
# every control character but tab and newline (those are folded to spaces first), the line separators, and the invisible characters that change how text
# reads or hide it: zero-width characters, direction marks, bidi overrides and isolates, the byte order mark, the soft hyphen, the Arabic letter mark, the Mongolian vowel separator, variation selectors, the blank "filler" letters (Hangul fillers, the combining grapheme joiner, the braille blank), musical format controls, interlinear annotation marks and the Unicode tag characters (which can hide a whole message in plain sight)
_CONTROL = re.compile("[\x00-\x08\x0b-\x1f\x7f-\x9f\u2028\u2029\u200b-\u200f\u202a-\u202e\u2060-\u2064\u2066-\u2069\ufeff\u00ad\u061c\u180e\ufe00-\ufe0f\ufff9-\ufffb\u3164\u115f\u1160\uffa0\u034f\u2800\U0001d173-\U0001d17a\U000e0000-\U000e007f\U000e0100-\U000e01ef]")


class PinsUnreadable(RuntimeError):
    """The pins cannot be read or written safely (a link where a file should be, a folder outside the data folder, a disk that refused)."""


def has_control(text: str) -> bool:
    return _CONTROL.search(text) is not None


def clean_ref(raw: object) -> dict | None:
    """The link back to where a pin came from, or None for a ref that is not one. Only known keys, only short plain values, web addresses only http(s)."""
    if not isinstance(raw, dict):
        return None
    ref: dict[str, object] = {}
    for key, value in raw.items():
        if key in REF_TEXT:
            if not isinstance(value, str) or not value or len(value) > REF_TEXT[key] or has_control(value):
                return None
            if key == "url" and not re.fullmatch(r"https?://[^\s]+", value):
                return None
            ref[key] = value
        elif key in REF_NUMBERS:
            if not isinstance(value, int) or isinstance(value, bool) or value < 0 or value > 100_000_000:
                return None
            ref[key] = value
        else:
            return None
    return ref


def optional_text(raw: object, limit: int) -> str | None | bool:
    """None for absent, the text when it is short plain text, False when it is something else."""
    if raw is None:
        return None
    if not isinstance(raw, str) or len(raw) > limit or has_control(raw):
        return False
    return raw or None


def clean_pin(raw: object) -> dict | None:
    """A pin line read from disk, checked field by field; None when anything is off. (A new pin from a request has its own, stricter path in pins.py.)"""
    if not isinstance(raw, dict) or raw.get("rec") != "pin":
        return None
    pid, text, quote, tool, key = raw.get("id"), raw.get("text"), optional_text(raw.get("quote"), PIN_QUOTE_CHARS), optional_text(raw.get("tool"), PIN_TOOL_CHARS), optional_text(raw.get("key"), PIN_KEY_CHARS)
    ref = None if raw.get("ref") is None else clean_ref(raw.get("ref"))
    if not isinstance(pid, str) or not PIN_ID.fullmatch(pid) or not isinstance(text, str) or not text or len(text) > PIN_RECORD_TEXT_CHARS or has_control(text):
        return None
    t = raw.get("t")
    kind, origin, source = raw.get("kind"), raw.get("origin"), raw.get("from")
    links = [raw.get("supersedes"), raw.get("supersededBy")]
    if raw.get("status") not in STATUSES or kind not in KINDS or origin not in ORIGINS or source not in FROMS:
        return None
    if not isinstance(t, int) or isinstance(t, bool) or t < 0 or quote is False or tool is False or key is False or (raw.get("ref") is not None and ref is None):
        return None
    if any(link is not None and (not isinstance(link, str) or not PIN_ID.fullmatch(link)) for link in links):
        return None
    if not isinstance(raw.get("edited"), bool) or not isinstance(raw.get("legacy", False), bool) or (kind == "hand") != (origin == "hand"):
        return None
    return {"rec": "pin", "id": pid, "t": t, "status": raw["status"], "kind": kind, "origin": origin, "from": source, "tool": tool, "text": text, "quote": quote, "ref": ref,
            "key": key, "supersedes": links[0], "supersededBy": links[1], "edited": raw["edited"], "legacy": raw.get("legacy", False)}


def clean_meta(raw: object) -> dict | None:
    if not isinstance(raw, dict) or raw.get("rec") != "meta":
        return None
    count, nxt, skipped = raw.get("count", 0), raw.get("next", 1), raw.get("skipped", 0)
    if any(not isinstance(n, int) or isinstance(n, bool) or n < 0 for n in (count, nxt, skipped)) or nxt < 1 or not isinstance(raw.get("migrated"), bool):
        return None
    meta: dict = {"rec": "meta", "v": 1, "migrated": raw["migrated"], "count": count, "skipped": skipped, "next": nxt}
    if "blocked" in raw:  # the undo tombstones (pin_marks.py): present once the store has written them, even when empty (an empty list is "none", not "not recorded yet")
        marks = clean_marks(raw["blocked"])
        if marks is None:
            return None
        meta["blocked"] = marks
    if "spent" in raw:
        spent = clean_spent(raw["spent"])
        if spent is None:
            return None
        meta["spent"] = spent
    return meta


def public(pin: dict) -> dict:
    """The pin as the routes show it: no storage fields, with the label the prompt will use."""
    return {"id": pin["id"], "t": pin["t"], "status": pin["status"], "kind": pin["kind"], "origin": pin["origin"], "from": pin["from"], "tool": pin["tool"],
            "label": LABELS.get(pin["from"]), "text": pin["text"], "quote": pin["quote"], "ref": pin["ref"], "key": pin["key"], "supersedes": pin["supersedes"],
            "supersededBy": pin["supersededBy"], "edited": pin["edited"], "legacy": pin["legacy"]}


@dataclass
class Loaded:
    meta: dict | None = None
    pins: list[dict] = field(default_factory=list)
    damaged: bool = False  # something was wrong: the original was (or must be) set aside, the good lines go on


def parse(data: bytes) -> Loaded:
    """Every good line of a file's bytes; a bad line (not UTF-8, not JSON, wrong shape, a repeated id, a second meta) marks the file damaged."""
    found, seen = Loaded(), set[str]()
    for line in data.split(b"\n"):
        if not line.strip():
            continue
        try:
            row = json.loads(line.decode("utf-8"))
        except (UnicodeDecodeError, ValueError):
            found.damaged = True
            continue
        pin, meta = clean_pin(row), clean_meta(row)
        if pin is not None and pin["id"] not in seen:
            seen.add(pin["id"])
            found.pins.append(pin)
        elif meta is not None and found.meta is None:
            found.meta = meta
        else:
            found.damaged = True
    return found


def read_file(path: Path) -> Loaded | None:
    """None when there is no file. A link, or anything that is not a plain file, is refused (PinsUnreadable): nothing is read through it."""
    try:
        info = os.lstat(path)
    except FileNotFoundError:
        return None
    except OSError as error:
        raise PinsUnreadable("the pins file cannot be read") from error
    if not stat.S_ISREG(info.st_mode):
        raise PinsUnreadable("the pins file is not a plain file (a link or a folder), so it was left alone")
    if info.st_size > PIN_FILE_MAX_BYTES:
        return Loaded(damaged=True)  # never read into memory; set aside by the caller
    try:
        fd = os.open(path, os.O_RDONLY | os.O_NOFOLLOW)
        with os.fdopen(fd, "rb") as handle:
            data = handle.read(PIN_FILE_MAX_BYTES + 1)
    except OSError as error:
        raise PinsUnreadable("the pins file cannot be read") from error
    return Loaded(damaged=True) if len(data) > PIN_FILE_MAX_BYTES else parse(data)


def set_aside(path: Path) -> Path:
    """Rename a damaged file out of the way whole (never deleted, never rewritten): `pins.damaged-<ms>.jsonl` beside it."""
    stamp = int(time.time() * 1000)
    for n in range(100):
        target = path.with_name(f"pins.damaged-{stamp}{'' if n == 0 else f'-{n}'}.jsonl")
        if not os.path.lexists(target):
            os.rename(path, target)
            return target
    raise PinsUnreadable("too many damaged copies of the pins file are waiting")


def serialize(meta: dict, pins: list[dict]) -> bytes:
    """One line per record, ASCII only (so any text, odd characters included, comes back byte for byte)."""
    rows = [meta, *pins]
    return "".join(json.dumps(row, ensure_ascii=True, separators=(",", ":")) + "\n" for row in rows).encode("ascii")


def write_file(path: Path, meta: dict, pins: list[dict]) -> None:
    """Write the file whole, then read it back and check the bytes and the records are what was meant. A file that does not read back the same raises."""
    data = serialize(meta, pins)
    if len(data) > PIN_FILE_MAX_BYTES:
        raise PinsUnreadable("the pins are too big to save")
    check = parse(data)
    if check.damaged or check.pins != pins or check.meta != meta:
        raise PinsUnreadable("the pins did not pass their own check, so nothing was saved")
    write_private(path, data, unique=True)
    try:
        fd = os.open(path, os.O_RDONLY | os.O_NOFOLLOW)
        with os.fdopen(fd, "rb") as handle:
            back = handle.read(PIN_FILE_MAX_BYTES + 1)
    except OSError as error:
        raise PinsUnreadable("the pins were saved but could not be read back") from error
    if back != data:
        raise PinsUnreadable("the saved pins do not match what was written")
