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

from . import notebook_rank

SAFE_ID = re.compile(r"^[A-Za-z0-9_-]{1,80}$")
MAX_TEXT = 20_000  # one message's text in the log and on a page
MAX_MESSAGES = 200  # one sync
PAGE_CHARS = 60_000  # a page read returns at most this much
SNIPPET = 160
KEEP_MAIL_PREF = "Margin.keepMailOutOfNotebook"  # the prefs key; "0" turns the privacy rule off, anything else (or nothing) leaves it on
GOOGLE_TOOLS = frozenset({"gmail_search", "gmail_read", "calendar_list", "google_accounts", "drive_search", "drive_read", "contacts_search", "tasks_list"})
PRIVATE = "(private: from your Google account)"
PRIVATE_PREF = "Margin.notebookPrivateChats"  # prefs key: a JSON list of chat ids kept out of the notebook
SUMMARY_INPUT = 6000  # characters of a page the small model reads
SUMMARY_WORDS = 60


class NotebookError(ValueError):
    pass


def _clip(text: object, limit: int = MAX_TEXT) -> str:
    value = text if isinstance(text, str) else ""
    return value if len(value) <= limit else value[:limit] + f"\n[... {len(value) - limit} more characters not kept]"


def _one_line(text: str, limit: int = 100) -> str:
    line = " ".join(text.split())
    return line if len(line) <= limit else line[: limit - 1] + "…"


class Notebook:
    def __init__(self, root: Path, prefs: object = None, keep_private: Callable[[], bool] = lambda: True) -> None:
        self.root = root
        self.keep_private = keep_private  # asked at every sync, so a changed setting applies at once
        self.lock = threading.Lock()
        self.private: set[str] = set()  # chats whose words are not written down (see refresh_private)
        self.prefs = prefs  # a Prefs (anything with .all() -> dict[str, str]); read again at every sync

    def refresh_private(self) -> None:
        all_prefs = getattr(self.prefs, "all", None)
        if not callable(all_prefs):
            return
        try:
            listed = json.loads(all_prefs().get(PRIVATE_PREF, "[]"))
        except (ValueError, AttributeError):
            return
        if isinstance(listed, list):
            self.private = {c for c in listed if isinstance(c, str)}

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
        self.refresh_private()
        hidden = conv in self.private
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
                if hidden:  # a private chat keeps the order of things, never the words
                    entry.update(text="", reasoning="", toolCalls="", private=True)
                elif private:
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
            asked = next((e["text"] for e in on if e["role"] == "user"), "") or ("(kept private)" if any(e.get("private") for e in on) else "(no message from the person)")
            tools = sorted({t for e in on for t in self._tools_of(e)})
            when = time.strftime("%m-%d %H:%M", time.localtime(on[0]["t"] / 1000))
            lines.append(f"{page} | {when} | {_one_line(asked)} | {', '.join(tools) or '-'}")
            summary = self._summary_path(folder, page)
            if summary.exists():
                lines.append(f"→ {_one_line(summary.read_text(encoding='utf-8'), 400)}")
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

    def search(self, conv: object, query: object, limit: int = notebook_rank.TOP) -> list[dict]:
        """The best pages for the words of the query, ranked (BM25; the person's own words count more than tool output),
        each with a piece of text around the best-matching place and its score. If ranking finds nothing, pages that
        contain every word as typed (the v1 behaviour, which also matches parts of words and file names)."""
        text_query = str(query or "")
        if not text_query.split():
            raise NotebookError("give some words to look for")
        folder = self._dir(conv)
        pages = folder / "pages"
        texts = {int(p.stem): p.read_text(encoding="utf-8") for p in sorted(pages.glob("????.md"))} if pages.exists() else {}
        weighted: dict[int, list[tuple[str, float]]] = {}
        for e in self._entries(folder):
            weighted.setdefault(e["page"], []).append((" ".join(str(e.get(k) or "") for k in ("text", "reasoning", "toolCalls")), notebook_rank.USER_WEIGHT if e["role"] == "user" else 1.0))
        ranked = notebook_rank.rank({p: weighted.get(p, [(t, 1.0)]) for p, t in texts.items()}, text_query)
        if ranked:
            return [{"page": p, "score": round(score, 3), "snippet": notebook_rank.snippet(texts[p], text_query, SNIPPET)} for p, score in ranked[:limit]]
        words = [w for w in text_query.lower().split() if w][:8]
        found = []
        for number, text in sorted(texts.items()):
            low = text.lower()
            if all(w in low for w in words):
                at = low.find(words[0])
                found.append({"page": number, "score": 0.0, "snippet": _one_line(text[max(0, at - SNIPPET // 2): at + SNIPPET], SNIPPET)})
        return found[:limit]

    @staticmethod
    def _summary_path(folder: Path, page: int) -> Path:
        return folder / "pages" / f"{page:04d}.summary.txt"

    def summarize_pending(self, conv: object, summarizer: Callable[[str], str], limit: int = 3) -> dict:
        """Write a short summary beside up to `limit` pages that have none (pages/0007.summary.txt; the page itself is
        never touched). One page at a time, never the latest page (it may still be growing, and it is the one the chat
        is working on), never a private one; stops at the first failure."""
        folder = self._dir(conv)
        entries = self._entries(folder)
        if not entries:
            return {"summarized": 0, "pending": 0, "failed": False}
        latest = max(e["page"] for e in entries)
        private = {e["page"] for e in entries if e.get("private")}
        todo = [p for p in sorted({e["page"] for e in entries}) if p != latest and p not in private and not self._summary_path(folder, p).exists()]
        done, failed = 0, False
        for page in todo[: max(0, limit)]:
            try:
                reply = summarizer(self.page(conv, page)[:SUMMARY_INPUT])
            except Exception:  # noqa: BLE001  any failure of the model stops the run; the page is tried again next time
                failed = True
                break
            words = str(reply or "").split()
            if not words:
                failed = True
                break
            self._summary_path(folder, page).write_text(" ".join(words[:SUMMARY_WORDS]), encoding="utf-8")
            done += 1
        if done:
            with self.lock:
                self._write_index(folder, self._entries(folder))
        return {"summarized": done, "pending": len(todo) - done, "failed": failed}

    def resume(self, conv: object, open_tasks: list[dict] | None = None) -> str:
        """'Where we were', built from the log with no model (see notebook_resume.py)."""
        from .notebook_resume import build_resume

        folder = self._dir(conv)
        return build_resume(self._entries(folder), self.index(conv), open_tasks or [])


def slots_idle(agent_url: str, timeout: float = 1.5) -> bool:
    """True only when llama-server answers /slots and no slot is working. Unreachable counts as not idle."""
    import urllib.request

    try:
        with urllib.request.urlopen(f"{agent_url.rstrip('/')}/slots", timeout=timeout) as response:
            slots = json.load(response)
    except (OSError, ValueError):
        return False
    return isinstance(slots, list) and not any(isinstance(s, dict) and s.get("is_processing") for s in slots)
