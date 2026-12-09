"""The actions ledger: one entry for every tool call a compaction folds, built by code from the messages (no model, so nothing is
embellished or forgotten). docs/plans/memory-v2.md section 4.

An assistant message holds its calls in `toolCalls` (JSON text, toolcalls.py); the tool message that answers has the call's id in
`toolCallId`. Each entry is {n, t, tool, args, ok, digest, facts, out, msg, private}:

  * `out` is the `output_read id=...` of a long result that digest.clip_with_ref saved whole. The facts are read from that whole
    text, so a fact in the middle of a long page is not lost with the part the chat never held.
  * A PRIVATE tool (privacy.py decides, as for episodes) keeps only its name and counter: args, digest, facts and out are empty and
    nothing of its output is read.
  * What the model is shown is the tail (`tail_text`): the newest lines that fit the budget, oldest dropped first.
"""

from __future__ import annotations

import json
import re
from collections.abc import Callable
from pathlib import Path
from typing import TypedDict

from .chatdirs import ChatDirs
from .digest import outputs
from .limits import OUTPUT_COPY_CHAT_MAX_BYTES, OUTPUT_COPY_MAX_BYTES
from .ledger_digest import digest_of, facts_of, failed, parse_args, short_args
from .toolcalls import parse_tool_calls

TAIL_LINES = 20  # the newest ledger lines the model sees after a compaction
FRAME_MAX_CHARS = 2800  # about 800 tokens at COMPACTION.CHARS_PER_TOKEN (3.5)
LINE_MAX = 240
KEPT_PRIVATE = "(kept private)"
OUT_REF = re.compile(r"\[full text: output_read id=([A-Za-z0-9_-]{16,64})\]")


class LedgerEntry(TypedDict):
    n: int
    t: int
    tool: str
    args: str
    ok: bool
    digest: str
    facts: list[str]
    out: str
    msg: str
    private: bool


def _text(content: object) -> str:
    if isinstance(content, str):
        return content
    if isinstance(content, list):
        return "\n".join(str(part.get("text", "")) for part in content if isinstance(part, dict) and part.get("type") == "text")
    return ""


def _as_int(value: object) -> int:
    return value if isinstance(value, int) and not isinstance(value, bool) else 0


def _as_str(value: object) -> str:
    return value if isinstance(value, str) else ""


def build_ledger(messages: list[dict], private: Callable[[str], bool], start: int = 1, full_text: Callable[[str], str | None] | None = None) -> list[LedgerEntry]:
    """The entries for the calls in `messages`, numbered from `start`, in the order the calls were made."""
    load = full_text or (lambda ident: outputs().load(ident))
    answers: dict[str, dict] = {}
    for message in messages:
        if message.get("role") == "tool" and _as_str(message.get("toolCallId")):
            answers[_as_str(message["toolCallId"])] = message
    entries: list[LedgerEntry] = []
    for message in messages:
        if message.get("role") != "assistant":
            continue
        for tool_call in parse_tool_calls(_as_str(message.get("toolCalls"))):
            name = tool_call["function"]["name"]
            answer = answers.get(tool_call["id"]) if tool_call["id"] else None
            entry: LedgerEntry = {"n": start + len(entries), "t": _as_int(message.get("timestamp")), "tool": name, "args": "", "ok": True,
                                  "digest": "", "facts": [], "out": "", "msg": _as_str(answer.get("id")) if answer else "", "private": private(name)}
            if not entry["private"]:
                args = parse_args(tool_call["function"]["arguments"])
                entry["args"] = short_args(args)
                if answer is None:
                    entry["ok"], entry["digest"] = False, "no result in this stretch"
                else:
                    text = _text(answer.get("content"))
                    ref = OUT_REF.search(text)
                    whole = (load(ref.group(1)) if ref else None) or text
                    entry["ok"] = not failed(text)
                    entry["digest"] = digest_of(name, args, whole)
                    entry["facts"] = facts_of(whole)
                    entry["out"] = f"output_read id={ref.group(1)}" if ref else ""
            entries.append(entry)
    return entries


def format_line(entry: LedgerEntry) -> str:
    """One readable line: `7. exec_shell_command pytest -q -> FAILED: digest [facts: a; b] [output_read id=...]`."""
    if entry["private"]:
        return f"{entry['n']}. {entry['tool']} {KEPT_PRIVATE}"
    state = "ok" if entry["ok"] else "FAILED"
    tail = (f" [facts: {'; '.join(entry['facts'])}]" if entry["facts"] else "") + (f" [{entry['out']}]" if entry["out"] else "")
    shown = "" if entry["digest"].startswith(entry["args"]) else f" {entry['args']}"  # most digests already begin with the arguments
    head = f"{entry['n']}. {entry['tool']}{shown} -> {state}: "
    room = max(0, LINE_MAX - len(head) - len(tail))
    digest = entry["digest"] if len(entry["digest"]) <= room else entry["digest"][: max(0, room - 1)].rstrip() + "…"
    return head + digest + tail


def tail_text(entries: list[LedgerEntry]) -> str:
    """The newest lines that fit (at most TAIL_LINES and FRAME_MAX_CHARS), oldest first, so the newest is last."""
    kept: list[str] = []
    used = 0
    for entry in reversed(entries[-TAIL_LINES:]):
        line = format_line(entry)
        if used + len(line) + 1 > FRAME_MAX_CHARS:
            break
        kept.append(line)
        used += len(line) + 1
    return "\n".join(reversed(kept))


# ---------------------------------------------------------------- files beside the episode

COPY_MAX_BYTES = OUTPUT_COPY_MAX_BYTES  # a public output up to this size is copied into the chat's folder (limits.py)
COPY_FOLDER_MAX_BYTES = OUTPUT_COPY_CHAT_MAX_BYTES


def _folder_size(folder: Path) -> int:
    return sum(p.stat().st_size for p in folder.glob("*.txt")) if folder.is_dir() else 0


def copy_outputs(entries: list[LedgerEntry], folder: Path) -> None:
    """Copy the public outputs the entries point at into <folder>/outputs/<id>.txt, so a pointer outlives the 30-day cleanup. Private
    entries have no pointer; an output over COPY_MAX_BYTES, or past the folder's cap, is left where it is."""
    target = ChatDirs.outputs_in(folder)
    for entry in entries:
        match = re.fullmatch(r"output_read id=([A-Za-z0-9_-]{16,64})", entry["out"])
        if entry["private"] or not match:
            continue
        text = outputs().load(match.group(1))
        size = len(text.encode("utf-8")) if text is not None else 0
        if text is None or size > COPY_MAX_BYTES or _folder_size(target) + size > COPY_FOLDER_MAX_BYTES:
            continue
        target.mkdir(parents=True, exist_ok=True)
        (target / f"{match.group(1)}.txt").write_text(text, encoding="utf-8")


def _read_entries(path: Path) -> list[LedgerEntry]:
    """The entries in one ledger-NN.jsonl. A damaged line is skipped."""
    found: list[LedgerEntry] = []
    for line in path.read_text(encoding="utf-8", errors="replace").splitlines():
        try:
            row = json.loads(line)
        except ValueError:
            continue
        if isinstance(row, dict) and isinstance(row.get("n"), int) and isinstance(row.get("tool"), str):
            found.append({"n": row["n"], "t": _as_int(row.get("t")), "tool": row["tool"], "args": _as_str(row.get("args")), "ok": row.get("ok") is not False,
                          "digest": _as_str(row.get("digest")), "facts": [f for f in row.get("facts", []) if isinstance(f, str)] if isinstance(row.get("facts"), list) else [],
                          "out": _as_str(row.get("out")), "msg": _as_str(row.get("msg")), "private": row.get("private") is True})
    return found


def entries_of(folder: Path, index: int) -> list[LedgerEntry]:
    """The entries of ONE compaction (ledger-NN.jsonl), or none when it has no ledger."""
    path = folder / f"ledger-{index:02d}.jsonl"
    return _read_entries(path) if path.is_file() and not path.is_symlink() else []


def previous_entries(folder: Path, before: int) -> list[LedgerEntry]:
    """The entries of the earlier compactions (ledger-NN.jsonl with NN below `before`), oldest first. A damaged line is skipped."""
    found: list[LedgerEntry] = []
    for path in sorted(folder.glob("ledger-*.jsonl")):
        match = re.fullmatch(r"ledger-(\d{2,4})\.jsonl", path.name)
        if match and int(match.group(1)) < before:
            found += _read_entries(path)
    return found


def write_ledger(folder: Path, index: int, entries: list[LedgerEntry]) -> None:
    """ledger-NN.jsonl (one entry per line) and ledger-NN.md (the readable lines)."""
    name = f"ledger-{index:02d}"
    (folder / f"{name}.jsonl").write_text("".join(json.dumps(e) + "\n" for e in entries), encoding="utf-8")
    (folder / f"{name}.md").write_text(f"# Actions ledger {index}\n\n" + "\n".join(format_line(e) for e in entries) + "\n", encoding="utf-8")
