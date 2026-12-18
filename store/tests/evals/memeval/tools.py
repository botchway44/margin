"""The tools the model has after a compaction, served in process (no store, no UI): the notebook tools, the file tools on the
saved episodes, and `search_chats`. Names and arguments follow the real tools (`ui/lib/agent-core/src/notebook-tool.ts`,
`ui/lib/agent-core/src/constants/search-chats.ts`); the results are formatted the way the UI formats them."""

from __future__ import annotations

import json
import re
from pathlib import Path

from chatstore.notebook import Notebook, NotebookError

OUTPUT_MAX = 8192


def _fn(name: str, description: str, properties: dict[str, str], required: list[str]) -> dict:
    return {"type": "function", "function": {"name": name, "description": description, "parameters": {
        "type": "object", "properties": {k: {"type": "string", "description": v} for k, v in properties.items()}, "required": required}}}


DEFINITIONS = [
    _fn("notebook_index", "Everything said in this chat is written down in your notebook, one page per turn. This lists the pages. Use it to look back at anything no longer in front of you (after a compaction) BEFORE saying you do not know.", {}, []),
    _fn("notebook_search", "Find the notebook pages of this chat that best match some words. Returns up to 8 page numbers, best first, with a short piece of text. Use a few distinctive words.", {"query": "A few words to look for"}, ["query"]),
    _fn("notebook_resume", "After the chat was compacted, read this first to see where you were.", {}, []),
    _fn("notebook_read", "Read one page of this chat's notebook in full, with tool calls and their results.", {"page": "The page number"}, ["page"]),
    _fn("grep_search", "Search files for a regular expression. Returns file:line: text.", {"pattern": "Regular expression", "path": "File or folder"}, ["pattern", "path"]),
    _fn("read_file", "Read a text file.", {"path": "File path"}, ["path"]),
    _fn("search_chats", "Search the user's OTHER chats (the current chat is hidden, you already see it) for messages containing words.", {"match": "Words that must all appear"}, ["match"]),
]
NAMES = tuple(d["function"]["name"] for d in DEFINITIONS)


NOTE_FILE = re.compile(r"(?:^|/)episodes/(?:node|group)-\d{2,4}\.md$")
EXACT_FILE = re.compile(r"(?:^|/)episodes(?:/(?:episode|ledger)-\d{2,4}\.[\w.]+)?/?$")
NOTES_PER_QUESTION, EXACT_PER_QUESTION = 2, 1  # the app's budget (ui .../utils/memory-budget.ts, COMPACTION.MEMORY_BUDGET)
BUDGET_REFUSED = "Memory budget used for this question: answer from what you have, or say it is not in your notes and ask."


class ToolBox:
    """One conversation's tools. `episodes` is the folder holding this chat's episode files; reads outside it are refused.
    `budget` (arm A3) mirrors the app: at most 2 notes opened and 1 exact-words lookup per question (`begin_question` starts a new one)."""

    def __init__(self, notebook: Notebook, conv: str, episodes: Path, other_chats: dict[str, str] | None = None, budget: bool = False, max_output: int = OUTPUT_MAX) -> None:
        self.notebook, self.conv, self.episodes = notebook, conv, episodes.resolve()
        self.other_chats = other_chats or {}
        self.budget, self.used = budget, {"note": 0, "exact": 0}
        self.refused = 0
        self.max_output = max_output  # a long chat in a small window: the app shrinks old tool output to stay under the window, so does the harness

    def begin_question(self) -> None:
        self.used, self.refused = {"note": 0, "exact": 0}, 0

    def _over_budget(self, name: str, args: dict[str, str]) -> bool:
        if not self.budget or name not in ("read_file", "grep_search"):
            return False
        found = self._inside(args.get("path", ""))
        path = str(found).replace("\\", "/") if found is not None else ""
        kind = "note" if NOTE_FILE.search(path) else "exact" if EXACT_FILE.search(path) else ""
        if not kind:
            return False
        if self.used[kind] >= (NOTES_PER_QUESTION if kind == "note" else EXACT_PER_QUESTION):
            self.refused += 1
            return True
        self.used[kind] += 1
        return False

    def run(self, name: str, arguments: str) -> str:
        try:
            args = json.loads(arguments or "{}")
        except json.JSONDecodeError:
            return "Error: the arguments were not valid JSON."
        if not isinstance(args, dict):
            return "Error: the arguments must be an object."
        arguments = {k: str(v) for k, v in args.items()}
        text = BUDGET_REFUSED if self._over_budget(name, arguments) else self._dispatch(name, arguments)
        return text if len(text) <= self.max_output else text[: self.max_output] + "\n[output cut]"

    def _dispatch(self, name: str, args: dict[str, str]) -> str:
        if name == "notebook_index":
            return self.notebook.index(self.conv) or "The notebook is empty."
        if name == "notebook_resume":
            return self.notebook.resume(self.conv) or "The notebook is empty."
        if name == "notebook_search":
            found = self.notebook.search(self.conv, args.get("query", ""))
            return "\n".join(f"page {f['page']} (score {f['score']}): {f['snippet']}" for f in found) or "No page matches those words."
        if name == "notebook_read":
            try:
                return self.notebook.page(self.conv, args.get("page", ""))
            except NotebookError as error:
                return f"Error: {error}"
        if name == "grep_search":
            return self._grep(args.get("pattern", ""), args.get("path", ""))
        if name == "read_file":
            path = self._inside(args.get("path", ""))
            return path.read_text(encoding="utf-8") if path and path.is_file() else "Error: no such file."
        if name == "search_chats":
            words = [w.lower() for w in args.get("match", "").split() if w]
            hits = [f"{cid}: {text[:240]}" for cid, text in self.other_chats.items() if words and all(w in text.lower() for w in words)]
            return "\n".join(hits[:5]) or "No other chat matches."
        return f"Error: unknown tool {name}."

    def _inside(self, raw: str) -> Path | None:
        path = (Path(raw) if Path(raw).is_absolute() else self.episodes / raw).resolve()
        return path if path == self.episodes or self.episodes in path.parents else None

    def _grep(self, pattern: str, raw: str) -> str:
        path = self._inside(raw)
        try:
            rx = re.compile(pattern, re.IGNORECASE)
        except re.error as error:
            return f"Error: bad pattern ({error})."
        if path is None:
            return "Error: that path is outside the allowed folder."
        files = sorted(path.glob("*.md")) if path.is_dir() else [path]
        out = [f"{f.name}:{n}: {line[:300]}" for f in files if f.is_file() for n, line in enumerate(f.read_text(encoding="utf-8").splitlines(), 1) if rx.search(line)]
        return "\n".join(out[:40]) or "No match."
