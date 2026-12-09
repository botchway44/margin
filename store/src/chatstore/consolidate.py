"""Merge the saved episodes into one tidy set of notes, with a stronger model, in the background.

Compaction (small local model) summarizes only the newest batch and saves it as a file (see
episodes.py). This module reads all those summaries and asks a stronger model, through the `claude`
command-line tool (`claude -p`, the user's own Claude login), to merge them into `consolidated.md`.
The chat then starts its next compaction from that, so the local model is never asked to re-summarize
old summaries and is never blocked while the merge runs.

Off unless the person turns it on in Settings: the summary text leaves this machine, so every request must carry
`allowExternal: true` and the store answers 403 without it (the old --claude-consolidate start flag is gone). The
original files are never changed or deleted: if the merge is bad, nothing is lost.

consolidated.md starts with a line `<!-- covers: N -->` meaning it merged episodes 1..N.
"""

from __future__ import annotations

import json
import re
import subprocess
import threading
import time
from pathlib import Path

from .chatdirs import ChatDirs

COVERS = re.compile(r"^<!-- covers: (\d+) -->")
EPISODE_FILE = re.compile(r"^episode-(\d{2,4})\.summary\.md$")
# How much original text one merge reads (characters, about 4 per token). Older episodes beyond it
# are given as their short summaries instead.
MAX_RAW_CHARS = 300_000
SYSTEM_PROMPT = (
    "You write the notes of a long conversation, from its parts. A part is either the original "
    "messages, word for word, or notes written earlier. Keep every concrete fact, name, number, quote, "
    "decision, rule the user set, and open question from every part, including small ones said once. "
    "Never invent anything. Merge duplicates and keep the order of events. Use plain simple words. "
    "Output only the notes, nothing else."
)
DEFAULT_COMMAND = [
    "claude", "-p", "--model", "sonnet", "--tools", "", "--no-session-persistence",
    "--disable-slash-commands", "--setting-sources", "", "--strict-mcp-config", "--output-format", "json",
    "--append-system-prompt", SYSTEM_PROMPT,
]


def episode_numbers(folder: Path) -> list[int]:
    if not folder.is_dir():
        return []
    return sorted(int(m.group(1)) for p in folder.iterdir() if (m := EPISODE_FILE.match(p.name)))


def read_summary(folder: Path, number: int) -> str:
    text = (folder / f"episode-{number:02d}.summary.md").read_text(encoding="utf-8")
    return re.sub(r"^# Summary of episode \d+\n\n", "", text).strip()


def contiguous(numbers: list[int], upto: int) -> bool:
    """Episodes 1..upto all exist."""
    return upto >= 0 and numbers[:upto] == list(range(1, upto + 1))


def read_transcript(folder: Path, number: int) -> str:
    path = folder / f"episode-{number:02d}.transcript.md"
    if not path.is_file():
        return ""
    text = path.read_text(encoding="utf-8")
    return re.sub(r"^# .*?\n\n.*?word for word\.\n\n", "", text, count=1, flags=re.S).strip()


def build_input(folder: Path, numbers: list[int]) -> str:
    """Original messages for as many episodes as fit (newest first), the short summary for the older
    ones. Reading the originals is what lets the merge recover a fact the small model left out."""
    raw: dict[int, str] = {}
    used = 0
    for n in reversed(numbers):
        text = read_transcript(folder, n)
        if text and used + len(text) <= MAX_RAW_CHARS:
            raw[n] = text
            used += len(text)
    parts = []
    for n in numbers:
        if n in raw:
            parts.append(f"## Part {n} (the original messages)\n\n{raw[n]}")
        else:
            parts.append(f"## Part {n} (notes written earlier)\n\n{read_summary(folder, n)}")
    return "\n\n".join(parts)


def read_consolidated(folder: Path) -> tuple[str, int] | None:
    path = folder / "consolidated.md"
    if not path.is_file():
        return None
    text = path.read_text(encoding="utf-8")
    match = COVERS.match(text)
    if not match:
        return None
    return text[match.end():].strip(), int(match.group(1))


def notes_for(folder: Path, expect: int) -> dict:
    """What the chat should start its next compaction from, if the files can stand in for the
    notes stored in the chat: episodes 1..expect must all be saved. Otherwise (a chat compacted
    before episodes were saved) nothing is offered and the chat uses its own notes."""
    numbers = episode_numbers(folder)
    if expect < 1 or not contiguous(numbers, expect):
        return {"usable": False}
    merged = read_consolidated(folder)
    covers = merged[1] if merged is not None and merged[1] <= expect else 0
    return {
        "usable": True,
        "consolidated": merged[0] if merged is not None and covers else None,
        "covers": covers,
        "later": [read_summary(folder, n) for n in range(covers + 1, expect + 1)],
    }


def consolidate(folder: Path, run_dir: Path, command: list[str] | None = None, timeout: float = 300) -> int:
    """Merge all saved summaries (the chat's episodes folder). `run_dir` is a clean folder to run the command in. Returns how many
    episodes the new consolidated.md covers."""
    numbers = episode_numbers(folder)
    if not numbers or not contiguous(numbers, len(numbers)):
        raise ValueError("the episodes are not 1..N, nothing to merge")
    started = time.monotonic()
    done = subprocess.run(
        command or DEFAULT_COMMAND,
        input=build_input(folder, numbers),
        capture_output=True,
        text=True,
        timeout=timeout,
        cwd=str(run_dir),  # a clean folder: no project instructions get loaded
        check=False,
    )
    if done.returncode != 0:
        raise RuntimeError(f"the merge command failed: {done.stderr.strip()[:300]}")
    try:
        data = json.loads(done.stdout)
        text = data.get("result", "") if not data.get("is_error") else ""
    except json.JSONDecodeError:
        text = done.stdout
    text = text.strip()
    if not text:
        raise RuntimeError("the merge command returned nothing")
    (folder / "consolidated.md").write_text(
        f"<!-- covers: {len(numbers)} -->\n{text}\n<!-- merged in {time.monotonic() - started:.1f}s -->\n", encoding="utf-8"
    )
    return len(numbers)


class Consolidator:
    """Runs merges on a background thread, one per conversation at a time."""

    def __init__(self, dirs: ChatDirs, command: list[str] | None = None) -> None:
        self.dirs = dirs
        self.command = command
        self._running: set[str] = set()
        self._lock = threading.Lock()
        self.last_error: dict[str, str] = {}

    def start(self, conv_id: str) -> bool:
        """False if one is already running for this conversation."""
        with self._lock:
            if conv_id in self._running:
                return False
            self._running.add(conv_id)
        (self.dirs.root / "claude-run").mkdir(parents=True, exist_ok=True)
        threading.Thread(target=self._run, args=(conv_id,), daemon=True).start()
        return True

    def _run(self, conv_id: str) -> None:
        try:
            consolidate(self.dirs.episodes(conv_id), self.dirs.root / "claude-run", self.command)
            self.last_error.pop(conv_id, None)
        except Exception as error:  # noqa: BLE001  a failed merge must never hurt the chat
            self.last_error[conv_id] = str(error)
        finally:
            with self._lock:
                self._running.discard(conv_id)

    def running(self, conv_id: str) -> bool:
        with self._lock:
            return conv_id in self._running
