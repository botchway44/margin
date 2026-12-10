"""The memory a margin-agent run keeps: the same files the app keeps for a chat, in a private folder.

A run is one chat with the id `cli-<name>`: its notebook (log, pages, index), one episode per compaction (the exact messages and the summary),
and `progress.md` (how the last run ended), so a later run on the same name can carry on. Nothing is written outside the folder it is given.
"""

from __future__ import annotations

import json
import re
import time
from pathlib import Path

from .chatdirs import ChatDirs
from .episodes import save_episode
from .notebook import Notebook

NAME = re.compile(r"^[A-Za-z0-9-]{1,60}$")


class RunMemory:
    def __init__(self, root: Path, name: str) -> None:
        if not NAME.match(name):
            raise ValueError("a run name is letters, digits and dashes")
        self.dirs = ChatDirs.at(root)
        self.conv = f"cli-{name}"
        self.notebook = Notebook(self.dirs)
        self._episode = 0
        self._log: Path | None = None

    def to_app(self, messages: list[dict[str, object]]) -> list[dict[str, object]]:
        """The run's OpenAI-style messages in the shape the notebook and episodes take. Ids follow the position, so a repeat sync adds nothing."""
        now = int(time.time() * 1000)
        out: list[dict[str, object]] = []
        for index, message in enumerate(messages):
            role = message.get("role")
            if role == "system":
                continue
            calls = message.get("tool_calls")
            content = message.get("content")
            out.append({
                "id": f"m{index}", "role": role, "content": content if isinstance(content, str) else "",
                "toolCalls": json.dumps(calls) if calls else "", "toolCallId": str(message.get("tool_call_id") or ""), "timestamp": now,
            })
        return out

    def sync(self, messages: list[dict[str, object]]) -> None:
        self.notebook.sync(self.conv, self.to_app(messages))

    def episode(self, replaced: list[dict[str, object]], summary: str) -> None:
        self._episode += 1
        save_episode(self.dirs, self.conv, self._episode, self.to_app(replaced), summary, title=self.conv)

    def _progress_file(self) -> Path:
        return self.dirs.chat(self.conv) / "progress.md"

    def progress(self, outcome: str, task: str) -> None:
        path = self._progress_file()
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text(f"# Progress\n\nTask: {task[:500]}\n\nOutcome: {outcome[:1000]}\n", encoding="utf-8")

    def resume_text(self) -> str:
        try:
            return self._progress_file().read_text(encoding="utf-8")
        except OSError:
            return ""

    def log_path(self) -> Path:
        """The run's own log file, computed once per RunMemory so every call in one run returns the same path."""
        if self._log is None:
            folder = self.dirs.chat(self.conv) / "runs"
            folder.mkdir(parents=True, exist_ok=True)
            self._log = folder / (time.strftime("%Y%m%d-%H%M%S") + ".log")
        return self._log
