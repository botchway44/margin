"""The person's OWN words in a chat, for the scheduled consolidation (me_consolidate.py): the only text a line may be quoted from to be written into me/ without asking."""

from __future__ import annotations

from collections.abc import Callable

from . import sourcelog
from .chatdirs import BadChatId, ChatDirs
from .pins_file import PinsUnreadable, read_file


def _is_theirs(pin: dict) -> bool:
    """A pin counts as the person's words only while it is active or older (not removed or replaced) and was written by hand (kind and origin "hand", from "you"). A model-written automatic pin also says from "you", but its text is the model's paraphrase of a quote, so
    it is not their words; neither is anything of the assistant, a tool, a run or the web."""
    return (isinstance(pin.get("text"), str) and pin.get("status") in ("active", "older") and pin.get("from") == "you" and pin.get("kind") == "hand"
            and pin.get("origin") == "hand")


def pin_texts(dirs: ChatDirs) -> Callable[[str], list[str]]:
    """conv -> the text of the pins that are the person's own words (see _is_theirs), read without changing anything (the pins store itself would tidy a file it opens)."""

    def texts(conv: str) -> list[str]:
        out: list[str] = []
        try:
            for path in (dirs.pins_file(conv), dirs.pins_older_file(conv)):
                loaded = read_file(path)
                out += [p["text"] for p in (loaded.pins if loaded is not None and not loaded.damaged else []) if _is_theirs(p)]
        except (PinsUnreadable, OSError, BadChatId):
            sourcelog.write("scheduler", "consolidate.pins_unreadable", conv=conv)  # fewer own words: a line is proposed, not written
        return out

    return texts


def owner_words(messages: Callable[[str], list[dict]], pins: Callable[[str], list[str]]) -> Callable[[str], list[str]]:
    """conv -> the person's OWN words in that chat: the text of their messages (role user) and the text of the chat's pins. A line may be written into me/ without asking only
    when its quote is in these. The notes files are NOT among them (the chat's model writes those, and me/notes.md is read by every chat), and neither is a tool result or
    anything an assistant said."""

    def words(conv: str) -> list[str]:
        found: list[str] = []
        try:
            for doc in messages(conv):
                if doc.get("role") != "user":
                    continue
                content = doc.get("content")
                if isinstance(content, str):
                    found.append(content)
                elif isinstance(content, list):
                    found += [str(part.get("text", "")) for part in content if isinstance(part, dict) and part.get("type") == "text"]
            found += pins(conv)
        except (OSError, ValueError, KeyError):
            sourcelog.write("scheduler", "consolidate.messages_unreadable", conv=conv)
            return found
        return found

    return words
