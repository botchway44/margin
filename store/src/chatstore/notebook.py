"""The notebook: everything a chat said and thought, written down as it happens, so nothing depends on the context window.

    ~/.margin/workspaces/<ws>/chats/<chat id>/notebook/  (chats/<chat id>/notebook/ until the workspaces migration; it was ~/.margin/notebooks/<chat id>/ before memory v2; chatdirs.py moves it)
        log.jsonl        append-only: every message once, in order (the person's words, the model's reasoning,
                         its answers, each tool call and each tool result). Never rewritten.
        pages/0001.md    one page per turn (a turn starts at a message from the person), in plain text
        index.md         one line per page: number, time, what the person asked, the tools used
        written.json     ids already in the log (so a sync can send the same messages again safely)

The idea (the person's, 2026-12-06): like a notebook in class or a shopping list. When the window fills up, the
chat can be freed and carry on, because the notes are on disk; to look back, the model reads the index and opens
only the pages it needs, then lets them go. Summaries and the other stored notes stay as they are.

Retrieval: an index line per page, and a ranked word search over an FTS5 index in index/notebook.sqlite (fts_files.py).
"""

from __future__ import annotations

import json
import os
import threading
import time
from collections.abc import Callable
from dataclasses import replace
from pathlib import Path

from . import notebook_rank
from .chatdirs import BadChatId, ChatDirs
from .small_lane import LaneBusy
from .fts_files import FileIndex
from .limits import MESSAGE_CHARS
from .privacy import PRIVATE_MARK, ToolTraffic, is_private, redact_private_tool_output
from .toolcalls import call_names, tool_names

MAX_TEXT = MESSAGE_CHARS  # one message's text in the log and on a page (limits.py)
MAX_MESSAGES = 200  # one sync
PAGE_CHARS = 60_000  # a page read returns at most this much
EMBED_CHARS = PAGE_CHARS  # a page gives the meaning index at most this much (the same cut the benchmark proxy makes on pages)
SNIPPET = 160
KEEP_MAIL_PREF = "Margin.keepMailOutOfNotebook"  # the prefs key (the name is older than the rule); "0" turns the private-tool rule off, anything else (or nothing) leaves it on
PRIVATE = PRIVATE_MARK  # kept under this name for the code and tests that import it from here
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
    def __init__(self, dirs: ChatDirs, prefs: object = None, keep_private: Callable[[], bool] = lambda: True, private_tool: Callable[[str], bool] = is_private, known: Callable[[str], bool] = lambda conv: True) -> None:
        self.dirs = dirs
        self.known = known  # does this chat still have a conversation row? A deleted chat's files stay on disk but are never indexed again (D1)
        self.keep_private = keep_private  # asked at every sync, so a changed setting applies at once
        self.private_tool = private_tool  # is a tool's output and input private? (privacy.py: the connectors say)
        self.lock = threading.Lock()
        self.private: set[str] = set()  # chats whose words are not written down (see refresh_private)
        self.index_file = FileIndex(dirs.index / "notebook.sqlite")  # word search over the pages (fts_files.py); derived, rebuilt from the log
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
        try:
            return self.dirs.notebook(conv)  # the first time a chat is opened, its old folder is moved here
        except BadChatId as error:
            raise NotebookError("give the chat's id") from error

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

    def logged_ids(self, conv: object) -> set[str]:
        """The ids of the messages the chat's log holds now."""
        return {e["id"] for e in self._entries(self._dir(conv)) if isinstance(e.get("id"), str)}

    def sync(self, conv: object, messages: object, limit: int = MAX_MESSAGES) -> dict:
        """Append the messages not written yet (by id) and rewrite the pages they belong to. `limit`: how many of the messages are read (the page sends at most MAX_MESSAGES; a rebuild passes all in one go)."""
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
            live = not entries or self.known(str(conv))  # a chat with no log yet is new (its conversation row may not be saved yet); a chat with a log and no conversation row was deleted
            if live:
                self._ensure_index(conv, folder, entries, check=False)  # an index that is behind the log is rebuilt BEFORE new pages are added to it
            turn = max((e.get("page", 0) for e in entries), default=0)
            added = []
            private = self.keep_private()
            names = call_names(e.get("toolCalls") for e in entries) if private else {}
            for m in messages[:limit]:
                if not isinstance(m, dict) or not isinstance(m.get("id"), str) or m["id"] in written:
                    continue
                role = m.get("role")
                if role not in ("user", "assistant", "tool", "system"):
                    continue
                if role == "user" and not m.get("synthetic"):
                    turn += 1  # the person spoke: a new page
                turn = max(turn, 1)
                # redact BEFORE clipping: a call cut in the middle is no longer readable, and an unreadable call would be kept whole
                raw = ToolTraffic(role, m["content"] if isinstance(m.get("content"), str) else "", m["toolCalls"] if isinstance(m.get("toolCalls"), str) else "",
                                  m["toolCallId"] if isinstance(m.get("toolCallId"), str) else "")
                if hidden:  # a private chat keeps the order of things, never the words
                    entry = self._entry(m, turn, replace(raw, text="", tool_calls=""), reasoning="", private=True)
                else:
                    kept = redact_private_tool_output(raw, names, self.private_tool) if private else raw
                    entry = self._entry(m, turn, kept, reasoning=_clip(m.get("reasoning")), private=False)
                added.append(entry)
                written.add(m["id"])
            if added:
                with open(folder / "log.jsonl", "a", encoding="utf-8") as log:
                    for entry in added:
                        log.write(json.dumps(entry) + "\n")
                    log.flush()
                    os.fsync(log.fileno())
                entries += added
                by_page: dict[int, list[dict]] = {}
                for e in entries:
                    by_page.setdefault(e["page"], []).append(e)  # grouped once: a long rebuild touches thousands of pages
                touched = sorted({e["page"] for e in added})
                for page in touched:
                    self._write_page(folder, page, by_page[page])
                self._write_index(folder, entries)
                for page in touched if live else ():  # a deleted chat's log is still written, but its pages are never indexed, queued or embedded
                    self.index_file.put(str(conv), str(page), *self._page_parts(by_page[page]), stamp=self._stamp(folder), embed=self._embed_of(conv, by_page[page]))
                tmp = written_file.with_suffix(".tmp")
                tmp.write_text(json.dumps(sorted(written)))
                os.replace(tmp, written_file)
            return {"added": len(added), "pages": turn}

    @staticmethod
    def _stamp(folder: Path) -> str:
        log = folder / "log.jsonl"
        return str(log.stat().st_size) if log.exists() else "0"

    @staticmethod
    def _page_parts(entries: list[dict]) -> tuple[str, str]:
        """The person's words, and everything else on the page. The entries are already redacted (private tools, private chats)."""
        mine = " ".join(str(e.get("text") or "") for e in entries if e["role"] == "user")
        fields = lambda e: ("reasoning", "toolCalls") if e["role"] == "user" else ("text", "reasoning", "toolCalls")  # a user's text is in `mine`
        other = " ".join(str(e.get(k) or "") for e in entries for k in fields(e))
        return mine, other

    @staticmethod
    def _page_embed(entries: list[dict]) -> str:
        """What the meaning index may hold of a page: the person's words and the answers, nothing else (no thinking, no tool calls, no tool results; C-445 owner decision).
        A subset of the word-search text, and already redacted like it."""
        text = "\n".join(str(e.get("text") or "") for e in entries if e["role"] in ("user", "assistant") and e.get("text"))
        return text[:EMBED_CHARS]  # after redaction (the entries are already redacted)

    def _embed_of(self, conv: object, entries: list[dict]) -> str | None:
        """None for a chat on the private list (the meaning worker also checks the list again before it embeds anything)."""
        return None if conv in self.private else self._page_embed(entries)

    def _ensure_index(self, conv: object, folder: Path, entries: list[dict], check: bool = True) -> None:
        """Rebuild the chat's search rows from its log when the index is behind it (a notebook written before the index
        existed, a deleted index file). Cheap when nothing changed: one comparison."""
        if check and not self.known(str(conv)):  # a deleted chat: never rebuilt, queued or embedded (its files stay on disk)
            if self.index_file.stamp(str(conv)) is not None:
                self.index_file.forget(str(conv))
            return
        stamp = self._stamp(folder)
        if self.index_file.stamp(str(conv)) == stamp:
            return
        by_page: dict[int, list[dict]] = {}
        for e in entries:
            by_page.setdefault(e["page"], []).append(e)
        self.index_file.rebuild(str(conv), {str(p): self._page_parts(es) for p, es in by_page.items()}, stamp, {str(p): self._embed_of(conv, es) for p, es in by_page.items()})

    @staticmethod
    def _entry(m: dict, turn: int, traffic: ToolTraffic, reasoning: str, private: bool) -> dict:
        """One line of the log, built once from the message and what is kept of it."""
        stamp = m.get("timestamp")
        entry: dict = {"id": m["id"], "page": turn, "t": stamp if isinstance(stamp, (int, float)) else time.time() * 1000,
                       "role": traffic.role, "text": _clip(traffic.text), "reasoning": reasoning,
                       "toolCalls": _clip(traffic.tool_calls, 8000), "toolCallId": traffic.tool_call_id or None}
        if private:
            entry["private"] = True
        return entry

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
                for name in tool_names(e.get("toolCalls")):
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
            tools = sorted({t for e in on for t in tool_names(e.get("toolCalls"))})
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
        """The best pages for the words of the query, ranked (FTS5 bm25; the person's own words count more than tool output),
        each with a piece of text around the best-matching place and its score. If ranking finds nothing, pages that
        contain every word as typed (the v1 behaviour, which also matches parts of words and file names)."""
        text_query = str(query or "")
        if not text_query.split():
            raise NotebookError("give some words to look for")
        folder = self._dir(conv)
        pages = folder / "pages"
        with self.lock:
            self._ensure_index(conv, folder, self._entries(folder))
        ranked = self.index_file.search(text_query, str(conv), limit)
        if ranked:
            return [{"page": int(r["key"]), "score": r["score"], "snippet": r["snippet"]} for r in ranked]
        texts = {int(p.stem): p.read_text(encoding="utf-8") for p in sorted(pages.glob("????.md"))} if pages.exists() else {}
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
        done, failed, busy = 0, False, False
        for page in todo[: max(0, limit)]:
            try:
                sent = self.page(conv, page)[:SUMMARY_INPUT]
                reply = summarizer(sent)
            except LaneBusy:  # the small model is taken by another job (small_lane.py): not a failure, the pages are tried again next time
                busy = True
                break
            except Exception:  # noqa: BLE001  any failure of the model stops the run; the page is tried again next time
                failed = True
                break
            words = str(reply or "").split()
            if not words:
                failed = True
                break
            with self.lock:  # the model took a while: a rebuild may have renumbered the pages meanwhile, and an old page's summary must not sit beside a new page
                try:
                    unchanged = self.page(conv, page)[:SUMMARY_INPUT] == sent
                except NotebookError:
                    unchanged = False
                if not unchanged:
                    continue  # the next run summarizes the new page
                self._summary_path(folder, page).write_text(" ".join(words[:SUMMARY_WORDS]), encoding="utf-8")
            done += 1
        if done:
            with self.lock:
                self._write_index(folder, self._entries(folder))
        return {"summarized": done, "pending": len(todo) - done, "failed": failed, **({"busy": True} if busy else {})}

    def resume(self, conv: object, open_tasks: list[dict] | None = None) -> str:
        """'Where we were', built from the log with no model (see notebook_resume.py)."""
        from .notebook_resume import build_resume

        folder = self._dir(conv)
        return build_resume(self._entries(folder), self.index(conv), open_tasks or [])
