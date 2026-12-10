"""What a chat's pins file remembers besides the pins (docs/plans/pins.md, C-202): the undo tombstones and the per-reply budget.

A tombstone is left when the person undoes an AUTOMATIC pin: the topic key, a digest of its words and a digest of its quote. While it stands, no automatic pin
with the same words, the same quote or the same topic key is made in THIS chat (other chats are never affected). It is lifted when the person pins the topic by hand,
puts the pin back, or says a correction for that key in a later message (the new value is allowed). Digests, not text: the file never copies what the person wrote twice.

The spent count is how many automatic pins one reply (one message of the person) has made. It is saved with the pins, so a restart, an Undo and a regenerated
reply cannot make two more. Both live in the `meta` line of pins.jsonl and are written by PinStore only.
"""

from __future__ import annotations

import hashlib
import re
import unicodedata

from .limits import PIN_KEY_CHARS

MARKS_MAX = 200  # tombstones kept per chat; the oldest go first
SPENT_MAX = 500  # replies whose budget is remembered; the oldest go first
REPLY_CHARS = 120
_HEX = re.compile(r"[0-9a-f]{40}")


def fold_words(text: str) -> tuple[str, ...]:
    """The words of a text in order and nothing else: punctuation, spacing and case are gone ("short answers, with examples!" and "Short answers with examples" are
    the same; "tea over coffee" and "coffee over tea" are not). Used to decide that an automatic pin the person undid (or that moved to Older pins) is the same one again."""
    return tuple(re.findall(r"\w+", unicodedata.normalize("NFC", text).casefold()))


def _digest(text: str | None) -> str | None:
    words = fold_words(text) if text else ()
    return hashlib.sha1(" ".join(words).encode()).hexdigest() if words else None


def _key(key: str | None) -> str | None:
    return key.casefold().strip() if isinstance(key, str) and key.strip() else None


def make_mark(text: str, key: str | None, quote: str | None) -> dict:
    """The tombstone of an undone automatic pin."""
    return {"key": _key(key), "w": _digest(text), "q": _digest(quote)}


def matches(mark: dict, text: str, key: str | None, quote: str | None = None) -> bool:
    """Is this pin (words, topic key, quote) the one the tombstone stands for?"""
    mine, said = _digest(text), _digest(quote)
    return bool(mark["w"] and mark["w"] == mine) or bool(_key(key) and mark["key"] == _key(key)) or bool(said and mark["q"] == said)


_LEAD = re.compile(r"^(?:(?:actually|no|nope|sorry|oops|wait|correction|i meant|i mean|what i meant)\b\W*)+", re.I)


def verdict(marks: list[dict], text: str, key: str | None, quote: str | None, correction: bool) -> tuple[bool, bool]:
    """For an automatic pin: (is it blocked, must the topic's tombstones be lifted once it is saved). A correction is let through on its topic only when its words,
    without the correction word ("actually", "no", "sorry"...), DIFFER from the undone pin's words; the same words again stay blocked."""
    hit = [m for m in marks if matches(m, text, key, quote)]
    if not hit:
        return False, False
    k = _key(key)
    if correction and k and _digest(_LEAD.sub("", text.strip())) not in {m["w"] for m in marks if m["key"] == k}:
        if all(m["key"] == k for m in hit):
            return False, True
    return True, False


def add_mark(marks: list[dict], mark: dict) -> None:
    """Add a tombstone (not twice), dropping the oldest beyond MARKS_MAX."""
    if mark not in marks:
        marks.append(mark)
    del marks[: max(len(marks) - MARKS_MAX, 0)]


def lift(marks: list[dict], text: str, key: str | None, quote: str | None = None, *, key_only: bool = False) -> bool:
    """Remove the tombstones this pin matches (by topic key alone when `key_only`: a correction has new words). True when any was removed."""
    k = _key(key)
    gone = [m for m in marks if (bool(k) and m["key"] == k) or (not key_only and matches(m, text, key, quote))]
    marks[:] = [m for m in marks if m not in gone]
    return bool(gone)


def count_spent(spent: dict[str, int], reply: str) -> None:
    """One more automatic pin made for this reply; the oldest replies are forgotten beyond SPENT_MAX."""
    spent[reply] = spent.pop(reply, 0) + 1
    while len(spent) > SPENT_MAX:
        del spent[next(iter(spent))]


def clean_marks(raw: object) -> list[dict] | None:
    """The tombstones of a meta line, checked field by field; None when anything is off."""
    if not isinstance(raw, list):
        return None
    marks: list[dict] = []
    for row in raw:  # one malformed tombstone is dropped alone; the rest of the line is kept
        if not isinstance(row, dict) or set(row) != {"key", "w", "q"}:
            continue
        key, w, q = row["key"], row["w"], row["q"]
        if key is not None and (not isinstance(key, str) or not key or len(key) > PIN_KEY_CHARS):
            continue
        if any(d is not None and (not isinstance(d, str) or not _HEX.fullmatch(d)) for d in (w, q)):
            continue
        marks.append({"key": key, "w": w, "q": q})
    return marks[-MARKS_MAX:]


def clean_spent(raw: object) -> dict[str, int] | None:
    """The per-reply counts of a meta line; None when anything is off."""
    if not isinstance(raw, dict) or len(raw) > SPENT_MAX:
        return None
    if any(not isinstance(k, str) or not 0 < len(k) <= REPLY_CHARS or not isinstance(v, int) or isinstance(v, bool) or not 0 < v < 1000 for k, v in raw.items()):
        return None
    return dict(raw)
