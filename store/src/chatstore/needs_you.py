"""The Needs-you list: which updates still wait on the person, and how to answer them. Pure code: no I/O, no clock reads (time is always passed in).

An update is OPEN when it is urgent, not handled, not latered past now, and its title does not already have a card in
"For you" (SKIP_PREFIXES). check_handle turns a person's answer (Done / Opened / Later) into a plain sentence when it
cannot be taken. trim keeps the list small without ever dropping an urgent item that is not handled (even one waiting on
Later), up to KEEP_OPEN_MAX of them."""

from __future__ import annotations

import math

SKIP_PREFIXES = ("Needs your input:", "Ready for your review:")  # these tasks already have a card in "For you"
HOW = ("done", "opened", "later")
MAX_LATER_SECONDS = 7 * 86400
KEEP_OPEN_MAX = 50


def is_open(item: dict, now: float) -> bool:
    """True only when the item still waits on the person: urgent, not handled, not latered past now, no card already."""
    if item.get("urgent") is not True or item.get("handled") not in (None, ""):
        return False
    later = item.get("laterUntil")
    if isinstance(later, (int, float)) and not isinstance(later, bool) and later > now:
        return False
    title = str(item.get("title", ""))
    return not any(title.startswith(prefix) for prefix in SKIP_PREFIXES)


def check_handle(how: object, until: object, now: float) -> str | None:
    """None when the answer is fine, else a plain sentence for a person."""
    if how not in HOW:
        return "That is not something you can do to an update."
    if how == "later":
        if not isinstance(until, (int, float)) or isinstance(until, bool) or not math.isfinite(until) or until <= now or until > now + MAX_LATER_SECONDS:
            return "Later needs a time in the next 7 days."
    elif until is not None:
        return "Only Later takes a time."
    return None


def trim(items: list[dict], limit: int, now: float) -> list[dict]:
    """At most `limit` items (newest first, original order kept). Urgent items that are not handled are kept first, newest
    KEEP_OPEN_MAX of them, even past `limit` and even while on Later; the room that is left goes to the newest other items,
    so the oldest of those are dropped first."""
    keep = {index for index, item in enumerate(items) if is_open(item, now) or is_open(item, math.inf)}
    keep = set(sorted(keep)[:KEEP_OPEN_MAX])
    room = limit - len(keep)
    for index in range(len(items)):
        if room <= 0:
            break
        if index not in keep:
            keep.add(index)
            room -= 1
    return [item for index, item in enumerate(items) if index in keep]
