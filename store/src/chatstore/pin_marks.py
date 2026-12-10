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
    return tuple(re.findall(r"\w+", unicodedata.normalize("NFKC", text).casefold()))


def _digest(text: str | None) -> str | None:
    words = fold_words(text) if text else ()
    return hashlib.sha1(" ".join(words).encode()).hexdigest() if words else None


def _key(key: str | None) -> str | None:
    return key.casefold().strip() if isinstance(key, str) and key.strip() else None


_FILLER = frozenset("""actually now still just really simply the a an my our your is are was were will be should it its that this so well
    nope yes sorry oops wait correction meant mean what i to clear please about around approximately approx roughly nearly circa on at
    ghs ghc ghana ok okay like has been thanks thank pls cedis cedi usd eur gbp ngn dollars dollar euros pounds naira gh""".split())
_NUMBER_COMMAS = re.compile(r"(?<=\d)[, \u00a0](?=\d{3}\b)")
_ZERO_CENTS = re.compile(r"(?<=\d)\.0+\b")
_LETTER_DIGIT = re.compile(r"(?<=[A-Za-z])(?=\d)|(?<=\d)(?=[A-Za-z])")
_POSSESSIVE = re.compile(r"(?<=\w)['\u2019]s\b")
_LEAD_NO = re.compile(r"^\W*(?:(?:no|nope|ok|okay)\b\W+)+", re.I)  # "No, my budget is ..." is a correction word at the start; "use no semicolons" is meaning


def value_of(text: str) -> str | None:
    """The VALUE a sentence states: its words in order, without filler: no filler (actually, now, still, just, the, my, is, about, on, sorry,
    please...), no currency words (cedis, GHS, usd...), thousands commas gone ("48,500" is "48500"), a leading "No," dropped; the other words kept in order, so
    "Please always use tabs" and "Always use tabs please" agree. "My budget is now 48,500 cedis" and "Actually, the budget is GHS 48500" give the same value."""
    plain = _POSSESSIVE.sub("", unicodedata.normalize("NFKC", text).strip())
    plain = _LETTER_DIGIT.sub(" ", _ZERO_CENTS.sub("", _NUMBER_COMMAS.sub("", _LEAD_NO.sub("", plain))))
    words = [w for w in fold_words(plain) if w not in _FILLER]  # in order: "tea over coffee" is not "coffee over tea"
    return hashlib.sha1(" ".join(words).encode()).hexdigest() if words else None


def make_mark(text: str, key: str | None, quote: str | None) -> dict:
    """The tombstone of an undone automatic pin."""
    return {"key": _key(key), "w": _digest(text), "q": _digest(quote), "v": value_of(text)}


def matches(mark: dict, text: str, key: str | None, quote: str | None = None) -> bool:
    """Is this pin (words, topic key, quote) the one the tombstone stands for?"""
    mine, said = _digest(text), _digest(quote)
    return (bool(mark["w"] and mark["w"] == mine) or bool(_key(key) and mark["key"] == _key(key)) or bool(said and mark["q"] == said)
            or bool(mark.get("v") and mark["v"] == value_of(text)))  # the same value in other words, with or without a topic key


def verdict(marks: list[dict], text: str, key: str | None, quote: str | None, correction: bool) -> tuple[bool, bool]:
    """For an automatic pin: (is it blocked, must the topic's tombstones be lifted once it is saved). The person's own new statement on an undone topic is let through
    only when its VALUE (value_of: the words without filler, numbers and currency normalised) DIFFERS from the undone pin's value, however it is reworded; the same value
    again stays blocked. A tombstone with no saved value (an older file) is compared by its whole words instead."""
    hit = [m for m in marks if matches(m, text, key, quote)]
    if not hit:
        return False, False
    k = _key(key)
    keyed = [m for m in marks if m["key"] == k]
    values = {m["v"] for m in keyed if m.get("v")}
    whole = {m["w"] for m in keyed if not m.get("v")}
    if correction and k and value_of(text) not in values and _digest(text) not in whole and all(m["key"] == k for m in hit):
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
        if not isinstance(row, dict) or not {"key", "w", "q"} <= set(row) <= {"key", "w", "q", "v"}:
            continue
        key, w, q, v = row["key"], row["w"], row["q"], row.get("v")
        if key is not None and (not isinstance(key, str) or not key or len(key) > PIN_KEY_CHARS):
            continue
        if any(d is not None and (not isinstance(d, str) or not _HEX.fullmatch(d)) for d in (w, q, v)):
            continue
        marks.append({"key": key, "w": w, "q": q, "v": v})
    return marks[-MARKS_MAX:]


def clean_spent(raw: object) -> dict[str, int] | None:
    """The per-reply counts of a meta line; None when anything is off."""
    if not isinstance(raw, dict) or len(raw) > SPENT_MAX:
        return None
    if any(not isinstance(k, str) or not 0 < len(k) <= REPLY_CHARS or not isinstance(v, int) or isinstance(v, bool) or not 0 < v < 1000 for k, v in raw.items()):
        return None
    return dict(raw)
