"""The scenarios of the golden file `golden/memory-implicit.json`: what a chat in an implicit workspace (and a chat with no workspace yet) is given
as notes. The golden was captured from the code BEFORE the workspaces loader change (origin/main at e39271a); the test compares today's output with it
byte for byte. Paths under the throwaway data folder are written as `<DATA>` so the file does not depend on where the test runs."""

from __future__ import annotations

from pathlib import Path

from chatstore.chatdirs import ChatDirs
from chatstore.db import Store
from chatstore.memory import load_memory_parts
from chatstore.workspaces import ConversationRules, Workspaces

ME_RULES = "Explain simply. Call me Kofi.\n"
ME_PROGRESS = "Level: knows fractions.\n"
CHAT_RULES = "This chat: maths, keep answers under five lines.\n"
CHAT_PROGRESS = "Lesson 3: decimals.\n"
CHAT_NOTES = "Kept: the exam is on Friday. " + "Revise the times tables before it. " * 12 + "\n"


def _write(path: Path, text: str) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(text, encoding="utf-8")


def _world(root: Path, implicit: bool) -> ChatDirs:
    dirs = ChatDirs.at(root)
    _write(root / "me" / "rules.md", ME_RULES)
    _write(root / "me" / "progress.md", ME_PROGRESS)
    if implicit:
        store = Store(":memory:")
        spaces = Workspaces(dirs, home=root / "home")
        rules = ConversationRules(store, spaces)
        store.bind_rules(rules)
        dirs.bind_workspaces(rules.workspace_of)
        store.put("conversations", [{"id": "chat-a", "name": "A", "lastModified": 1}])  # gets its own implicit workspace
    for name, text in (("rules.md", CHAT_RULES), ("progress.md", CHAT_PROGRESS), ("notes.md", CHAT_NOTES)):
        _write(dirs.chat("chat-a") / name, text)
    return dirs


def _clean(value: object, root: Path) -> object:
    if isinstance(value, str):
        return value.replace(str(root.resolve()), "<DATA>").replace(str(root), "<DATA>")
    if isinstance(value, list):
        return [_clean(v, root) for v in value]
    if isinstance(value, dict):
        return {k: _clean(v, root) for k, v in value.items()}
    return value


def scenarios(tmp: Path) -> dict[str, dict[str, object]]:
    """name -> {text, parts}: me-only; a chat with no workspace (the old layout); a chat in an implicit workspace; the same with a
    small window, so the notes are cut and a full copy is kept."""
    out: dict[str, dict[str, object]] = {}
    for label, implicit in (("legacy", False), ("implicit", True)):
        root = tmp / label
        dirs = _world(root, implicit)
        for name, conv, window in (("me-only", None, None), ("chat", "chat-a", None), ("chat-small-window", "chat-a", 1024)):
            text, parts = load_memory_parts(dirs, conv, window)
            # offsets depend on how long the throwaway path is, so each piece is kept as the text it covers (the notes are ASCII: UTF-16 offsets are indexes)
            pieces = [{k: v for k, v in p.items() if k not in ("start", "end")} | {"covers": text[int(str(p["start"])) : int(str(p["end"]))]} for p in parts]
            out[f"{label}/{name}"] = {"text": _clean(text, root), "parts": _clean(pieces, root)}
    return out
