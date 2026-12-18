"""Periodic memory: the original text of each batch of messages that a compaction summarized.

A compaction replaces a stretch of the chat with a summary, and a small model can leave a fact out
of it. So each compaction also saves what it summarized as plain files:

    chats/<conversation id>/episodes/episode-01.transcript.md   the messages, word for word
    chats/<conversation id>/episodes/episode-01.summary.md      what the summary said about them
    chats/<conversation id>/episodes/ledger-01.jsonl / .md      one entry per tool call, built by code (ledger.py)
    chats/<conversation id>/episodes/outputs/<id>.txt           copies of the public saved results a ledger line points at
    chats/<conversation id>/episodes/node-01.json / .md, group-NN, tree.json   the summary tree (memory_tree.py: made right after this, by the route; not by this function)

(the folder was `episodes/<conversation id>` before memory v2; chatdirs.py names every path and moves an old chat's folder here)

The transcript has the tool calls (one line each) as well as their results. The summary stays in the chat (semantic memory). The files are only opened when the model needs an
exact detail: it can search them with its file tools. Plain text, easy to read, grep and keep in git.
"""

from __future__ import annotations

import re
from collections.abc import Callable
from pathlib import Path

from .chatdirs import ChatDirs, check_id
from .fts_files import FileIndex
from .limits import EPISODE_INDEX_CHARS, EPISODE_MAX_BYTES, MESSAGE_CHARS
from .ledger import build_ledger, copy_outputs, previous_entries, tail_text, write_ledger
from .privacy import ToolTraffic, is_private, redact_private_tool_output
from .toolcalls import parse_tool_calls

MAX_MESSAGE_CHARS = MESSAGE_CHARS  # one huge tool result must not make a huge file (limits.py)
CALL_ARGS_CHARS = 300  # the arguments of one call, in the transcript
ROLES = {"user", "assistant", "tool", "system"}


def _text(content: object) -> str:
    if isinstance(content, str):
        return content
    if isinstance(content, list):
        return "\n".join(
            str(part.get("text", "")) if part.get("type") == "text" else "[attachment]"
            for part in content
            if isinstance(part, dict)
        )
    return ""


def save_episode(
    dirs: ChatDirs, conv_id: str, index: int, messages: list[dict], summary: str, title: str = "",
    keep_private: bool = True, private_tool: Callable[[str], bool] = is_private,
) -> dict[str, str]:
    """Write one episode. Returns the folder and the two file paths. The output of a private tool is replaced by the same
    mark the notebook uses (privacy.py), unless `keep_private` is False (the person turned that rule off). The tool calls are written
    too (one line each), and when the messages hold any, the actions ledger (ledger.py) is saved beside the episode: the reply's
    `ledger` is its tail, with the earlier compactions' lines before it, for the frame the model reads."""
    check_id(conv_id)
    if not isinstance(index, int) or not 1 <= index <= 9999:
        raise ValueError("bad episode number")
    folder = dirs.episodes(conv_id)
    folder.mkdir(parents=True, exist_ok=True)
    name = f"episode-{index:02d}"
    lines = [f"# {title or conv_id}: episode {index}", "", f"Conversation {conv_id}. The messages below were summarized by compaction {index}, word for word.", ""]
    names: dict[str, str] = {}
    for message in messages:
        said = message.get("role")
        role = said if isinstance(said, str) and said in ROLES else "unknown"
        text = _text(message.get("content")).strip()
        calls_text = message.get("toolCalls")
        calls_text = calls_text if isinstance(calls_text, str) else ""
        if keep_private:
            call_id = message.get("toolCallId")
            traffic = redact_private_tool_output(ToolTraffic(role, text, calls_text, call_id if isinstance(call_id, str) else ""), names, private_tool)
            text, calls_text = traffic.text, traffic.tool_calls
        if len(text) > MAX_MESSAGE_CHARS:
            text = text[:MAX_MESSAGE_CHARS] + f"\n[cut: {len(text) - MAX_MESSAGE_CHARS} more characters]"
        if text:
            lines += [f"## {role}", "", text, ""]
        if role == "assistant":
            for call in parse_tool_calls(calls_text):
                arguments = call["function"]["arguments"]
                arguments = arguments if len(arguments) <= CALL_ARGS_CHARS else arguments[:CALL_ARGS_CHARS] + "…"
                lines += [f"## assistant: called {call['function']['name']} {arguments}", ""]
    transcript = folder / f"{name}.transcript.md"
    summary_file = folder / f"{name}.summary.md"
    body = "\n".join(lines).encode("utf-8")
    if len(body) > EPISODE_MAX_BYTES:  # one episode file is capped (limits.py); the rest of that batch is only in the summary
        body = body[:EPISODE_MAX_BYTES].decode("utf-8", errors="ignore").encode("utf-8") + f"\n[episode file is full at {EPISODE_MAX_BYTES} bytes: the rest of these messages is not kept here]".encode("utf-8")
    transcript.write_bytes(body)
    summary_file.write_text(f"# Summary of episode {index}\n\n{summary.strip()}\n", encoding="utf-8")
    previous = previous_entries(folder, index)
    entries = build_ledger(messages, private_tool if keep_private else (lambda _name: False), start=previous[-1]["n"] + 1 if previous else 1)
    if entries:
        write_ledger(folder, index, entries)
        copy_outputs(entries, folder)
    _ensure(dirs, conv_id, lambda conv: True)  # a chat that is saving an episode is live. The new files are added to the search index (the whole chat is checked, so older ones are not missed)
    return {"dir": str(folder), "transcript": str(transcript), "summary": str(summary_file), "ledger": tail_text([*previous, *entries])}


SNIPPET = 200
EPISODE_FILE = re.compile(r"^episode-(\d{2,4})\.transcript\.md$")
_indexes: dict[Path, FileIndex] = {}


def _index_for(dirs: ChatDirs) -> FileIndex:
    if dirs.index not in _indexes:
        _indexes[dirs.index] = FileIndex(dirs.index / "episodes.sqlite")
    return _indexes[dirs.index]


def forget_episodes(dirs: ChatDirs, conv_id: str) -> None:
    """A deleted chat: its rows leave the episodes index (the file is not created for this)."""
    if (dirs.index / "episodes.sqlite").exists():
        _index_for(dirs).forget(conv_id)


def _stamp(folder: Path) -> str:
    """Which episode files a chat has and how big they are: changes when one is added, rewritten or removed."""
    return ",".join(f"{p.name}:{p.stat().st_size}" for p in sorted(folder.glob("episode-*.*.md")))


def _ensure(dirs: ChatDirs, conv_id: str, known: Callable[[str], bool]) -> None:
    """Index the episodes of a chat that were saved before the index existed (or after its file was deleted). The files hold
    the text already redacted, so reading them back cannot bring a private tool's output into the index."""
    folder = dirs.episodes_where_it_is(conv_id)  # an unmoved chat is read where it is: a search must not move it
    index = _index_for(dirs)
    if not known(conv_id):  # a deleted chat: its files stay on disk, but its rows are never built again
        if index.stamp(conv_id) is not None:
            index.forget(conv_id)
        return
    stamp = _stamp(folder) if folder.is_dir() else ""
    if index.stamp(conv_id) == stamp:
        return
    rows: dict[str, tuple[str, str]] = {}
    for path in sorted(folder.glob("episode-*.transcript.md")) if folder.is_dir() else []:
        match = EPISODE_FILE.match(path.name)
        if match:
            summary = path.with_name(path.name.replace(".transcript.", ".summary."))
            rows[str(int(match.group(1)))] = ("", path.read_text(encoding="utf-8", errors="replace")[:EPISODE_INDEX_CHARS] + "\n" + (summary.read_text(encoding="utf-8") if summary.exists() else ""))
    index.rebuild(conv_id, rows, stamp)


def search_episodes(dirs: ChatDirs, conv_id: str | None, query: str, limit: int = 8, *, known: Callable[[str], bool]) -> list[dict]:
    """The saved episodes that best match some words, best first: {conv, episode, score, snippet}. One chat, or every chat
    when conv_id is None."""
    if conv_id is not None:
        check_id(conv_id)
        _ensure(dirs, conv_id, known)
    else:
        for name in dirs.chat_ids_with_episodes():
            _ensure(dirs, name, known)
    return [{"conv": r["conv"], "episode": int(r["key"]), "score": r["score"], "snippet": r["snippet"]} for r in _index_for(dirs).search(query, conv_id, limit)]
