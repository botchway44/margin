"""The active pins of a chat as text for the scheduled consolidation (me_consolidate.py): live notes are pins now, so they are what the writer learns from."""

from __future__ import annotations

from . import sourcelog
from .chatdirs import BadChatId, ChatDirs
from .pins_file import PinsUnreadable, read_file


def active_pin_text(dirs: ChatDirs, conv: str) -> str:
    """The text of the chat's ACTIVE pins, one per line, read without changing anything. Removed, replaced and older pins are not here; an unreadable file is no text."""
    try:
        loaded = read_file(dirs.pins_file(conv))
    except (PinsUnreadable, OSError, BadChatId):
        sourcelog.write("scheduler", "consolidate.pins_unreadable", conv=conv)
        return ""
    if loaded is None or loaded.damaged:
        return ""
    return "\n".join(" ".join(p["text"].split()) for p in loaded.pins if p.get("status") == "active" and isinstance(p.get("text"), str))
