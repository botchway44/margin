"""The notebook: everything a chat said and thought, written down as it happens, so nothing depends on the context window.

    ~/.llama-ui-lab/notebooks/<chat id>/
        log.jsonl        append-only: every message once, in order (the person's words, the model's reasoning,
                         its answers, each tool call and each tool result). Never rewritten.
        pages/0001.md    one page per turn (a turn starts at a message from the person), in plain text
        index.md         one line per page: number, time, what the person asked, the tools used
        written.json     ids already in the log (so a sync can send the same messages again safely)

The idea (the person's, 2026-12-06): like a notebook in class or a shopping list. When the window fills up, the
chat can be freed and carry on, because the notes are on disk; to look back, the model reads the index and opens
only the pages it needs, then lets them go. Summaries and the other stored notes stay as they are.

Retrieval is plain on purpose (an index line per page and a word search); it is the part to improve next.
"""

from __future__ import annotations

import json
import os
import re
import threading
import time
from collections.abc import Callable
from pathlib import Path

SAFE_ID = re.compile(r"^[A-Za-z0-9_-]{1,80}$")
MAX_TEXT = 20_000  # one message's text in the log and on a page
MAX_MESSAGES = 200  # one sync
PAGE_CHARS = 60_000  # a page read returns at most this much
SNIPPET = 160
KEEP_MAIL_PREF = "Margin.keepMailOutOfNotebook"  # the prefs key; "0" turns the privacy rule off, anything else (or nothing) leaves it on
GOOGLE_TOOLS = frozenset({"gmail_search", "gmail_read", "calendar_list", "google_accounts"})
PRIVATE = "(private: from your Google account)"


class NotebookError(ValueError):
    pass


def _clip(text: object, limit: int = MAX_TEXT) -> str:
    value = text if isinstance(text, str) else ""
    return value if len(value) <= limit else value[:limit] + f"\n[... {len(value) - limit} more characters not kept]"


def _one_line(text: str, limit: int = 100) -> str:
    line = " ".join(text.split())
    return line if len(line) <= limit else line[: limit - 1] + "…"


class Notebook:
    def __init__(self, root: Path, keep_private: Callable[[], bool] = lambda: True) -> None:
        self.root = root
        self.keep_private = keep_private  # asked at every sync, so a changed setting applies at once
        self.lock = threading.Lock()

    def _dir(self, conv: object) -> Path:
        if not isinstance(conv, str) or not SAFE_ID.match(conv):
            raise NotebookError("give the chat's id")
        return self.root / conv

    def _entries(self, folder: Path) -> list[dict]:
        log = folder / "log.jsonl"
        if not log.exists():
            return []
        out = []
        for line in log.read_text(encoding="utf-8").splitlines():
            try:
                out.append(json.loads(line))
            except ValueError:
                continue
        return out

    def sync(self, conv: object, messages: object) -> dict:
        """Append the messages not written yet (by id) and rewrite the pages they belong to."""
        folder = self._dir(conv)
        if not isinstance(messages, list):
            raise NotebookError("messages is a list")
        with self.lock:
            folder.mkdir(parents=True, exist_ok=True)
            written_file = folder / "written.json"
            try:
                written = set(json.loads(written_file.read_text()))
            except (OSError, ValueError):
                written = set()
            entries = self._entries(folder)
            turn = max((e.get("page", 0) for e in entries), default=0)
            added = []
            private = self.keep_private()
            names = self._call_names(entries) if private else {}
            for m in messages[:MAX_MESSAGES]:
                if not isinstance(m, dict) or not isinstance(m.get("id"), str) or m["id"] in written:
                    continue
                role = m.get("role")
                if role not in ("user", "assistant", "tool", "system"):
                    continue
                if role == "user" and not m.get("synthetic"):
                    turn += 1  # the person spoke: a new page
                turn = max(turn, 1)
                entry = {"id": m["id"], "page": turn, "t": m.get("timestamp") if isinstance(m.get("timestamp"), (int, float)) else time.time() * 1000,
                         "role": role, "text": _clip(m.get("content")), "reasoning": _clip(m.get("reasoning")),
                         "toolCalls": _clip(m.get("toolCalls"), 8000), "toolCallId": m.get("toolCallId") if isinstance(m.get("toolCallId"), str) else None}
                if private:
                    names.update(self._call_names([entry]))
                    self._hide_google(entry, names)
                added.append(entry)
                written.add(m["id"])
            if added:
                with open(folder / "log.jsonl", "a", encoding="utf-8") as log:
                    for entry in added:
                        log.write(json.dumps(entry) + "\n")
                    log.flush()
                    os.fsync(log.fileno())
                entries += added
                for page in sorted({e["page"] for e in added}):
                    self._write_page(folder, page, [e for e in entries if e["page"] == page])
                self._write_index(folder, entries)
                tmp = written_file.with_suffix(".tmp")
                tmp.write_text(json.dumps(sorted(written)))
                os.replace(tmp, written_file)
            return {"added": len(added), "pages": turn}

    @staticmethod
    def _calls(entry: dict) -> list[dict]:
        try:
            calls = json.loads(entry.get("toolCalls") or "[]")
        except ValueError:
            return []
        return [c for c in calls if isinstance(c, dict)] if isinstance(calls, list) else []

    @classmethod
    def _call_names(cls, entries: list[dict]) -> dict[str, str]:
        """Tool call id -> tool name, from the assistant messages already written (or about to be)."""
        return {c["id"]: str(c.get("function", {}).get("name", "")) for e in entries for c in cls._calls(e) if isinstance(c.get("id"), str)}

    @classmethod
    def _hide_google(cls, entry: dict, names: dict[str, str]) -> None:
        """Mail and calendar text must not be copied into the notebook: say where it came from instead."""
        if entry["role"] == "tool" and names.get(entry.get("toolCallId") or "") in GOOGLE_TOOLS:
            entry["text"] = PRIVATE
        calls = cls._calls(entry)
        if any(c.get("function", {}).get("name") in GOOGLE_TOOLS for c in calls):
            for c in calls:
                function = c.get("function")
                if isinstance(function, dict) and function.get("name") in GOOGLE_TOOLS:
                    function["arguments"] = PRIVATE
            entry["toolCalls"] = json.dumps(calls)

    @staticmethod
    def _tools_of(entry: dict) -> list[str]:
        try:
            calls = json.loads(entry.get("toolCalls") or "[]")
        except ValueError:
            return []
        return [str(c.get("function", {}).get("name", "?")) for c in calls if isinstance(c, dict)]

    def _write_page(self, folder: Path, page: int, entries: list[dict]) -> None:
        parts = [f"# Page {page}", ""]
        for e in entries:
            when = time.strftime("%Y-%m-%d %H:%M", time.localtime(e["t"] / 1000))
            if e["role"] == "user":
                parts += [f"## The person ({when})", e["text"], ""]
            elif e["role"] == "assistant":
                if e.get("reasoning"):
                    parts += ["## Thinking", e["reasoning"], ""]
                if e.get("text"):
                    parts += ["## Answer", e["text"], ""]
                for name in self._tools_of(e):
                    parts += [f"## Tool call: {name}", e.get("toolCalls", ""), ""]
            elif e["role"] == "tool":
                parts += ["## Tool result", e["text"], ""]
            else:
                parts += ["## Note", e["text"], ""]
        pages = folder / "pages"
        pages.mkdir(exist_ok=True)
        (pages / f"{page:04d}.md").write_text("\n".join(parts), encoding="utf-8")

    def _write_index(self, folder: Path, entries: list[dict]) -> None:
        lines = ["# Notebook index", "page | when | what the person asked | tools", ""]
        for page in sorted({e["page"] for e in entries}):
            on = [e for e in entries if e["page"] == page]
            asked = next((e["text"] for e in on if e["role"] == "user"), "") or "(no message from the person)"
            tools = sorted({t for e in on for t in self._tools_of(e)})
            when = time.strftime("%m-%d %H:%M", time.localtime(on[0]["t"] / 1000))
            lines.append(f"{page} | {when} | {_one_line(asked)} | {', '.join(tools) or '-'}")
        (folder / "index.md").write_text("\n".join(lines) + "\n", encoding="utf-8")

    def index(self, conv: object) -> str:
        path = self._dir(conv) / "index.md"
        return path.read_text(encoding="utf-8") if path.exists() else ""

    def page(self, conv: object, page: object) -> str:
        try:
            number = int(str(page))
        except ValueError as error:
            raise NotebookError("give a page number from the index") from error
        path = self._dir(conv) / "pages" / f"{number:04d}.md"
        if not path.exists():
            raise NotebookError(f"there is no page {number}")
        text = path.read_text(encoding="utf-8")
        return text if len(text) <= PAGE_CHARS else text[:PAGE_CHARS] + f"\n[... page cut at {PAGE_CHARS} characters]"

    def search(self, conv: object, query: object, limit: int = 10) -> list[dict]:
        """Pages that contain all the words of the query (any case), with a short piece of text around the first one."""
        words = [w for w in str(query or "").lower().split() if w][:8]
        if not words:
            raise NotebookError("give some words to look for")
        pages = self._dir(conv) / "pages"
        found = []
        for path in sorted(pages.glob("*.md")) if pages.exists() else []:
            text = path.read_text(encoding="utf-8")
            low = text.lower()
            if all(w in low for w in words):
                at = low.find(words[0])
                found.append({"page": int(path.stem), "snippet": _one_line(text[max(0, at - SNIPPET // 2): at + SNIPPET], SNIPPET)})
        return found[:limit]
