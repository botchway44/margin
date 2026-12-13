"""Build ONE node of the summary tree from an episode's files (docs/plans/memory-v2.md section 5.2).

`code_node` needs no model: the transcript, the summary and the ledger of that compaction are enough for a valid node (title from the
first user line or the summary, covers from the summary, facts from the user's own sentences and from the ledger). It is also what
backfill makes for an episode saved before the tree existed. `with_model` adds what the small model wrote, after checking every quote.

The prompt, the JSON parsing and the quote checks live here and in tree_facts.py; the writing of files and the tree are memory_tree.py.
"""

from __future__ import annotations

import re
from collections import Counter
from pathlib import Path

from .chatdirs import ChatDirs
from .ledger import LedgerEntry, entries_of, format_line
from .limits import NODE_ANSWER_CHARS, NODE_ANSWERS, NODE_COVERS_CHARS, NODE_INPUT_CHARS, NODE_TITLE_CHARS
from .tree_facts import STOP, DECISION_KINDS_FOR_COUNT, Fact, merge, norm, parse_reply, sections, tool_facts, user_facts, verify_why
from .tree_fuzzy import fuzzy_would_keep

WORDS = re.compile(r"[A-Za-z][A-Za-z0-9_-]{3,}")

PROMPT = ("You write a short note about one part of a conversation, for an assistant that no longer has it. Return ONLY a JSON object, nothing else:\n"
          '{"title": "what this part was about, at most 60 characters", "covers": "one sentence, at most 140 characters", '
          '"answers": ["up to 4 short questions this part can answer"], '
          '"facts": [{"kind": "decision|rule|fact|tool|problem", "text": "one short statement", "quote": "words copied EXACTLY from the conversation"}]}\n'
          "Rules: at most 12 facts: the decisions, rules, names, numbers, codes, file paths, errors and what the tools found. EVERY fact needs a quote copied "
          "exactly, character for character, from the conversation below. A fact without an exact quote is thrown away, so do not add anything the conversation "
          "does not say. Return ONLY the JSON.")


def _summary_text(folder: Path, index: int) -> str:
    path = folder / f"episode-{index:02d}.summary.md"
    if not path.is_file() or path.is_symlink():
        return ""
    return re.sub(r"^# Summary of episode \d+\s*", "", path.read_text(encoding="utf-8", errors="replace")).strip()


def _cut(text: str, limit: int) -> str:
    text = norm(text)
    return text if len(text) <= limit else text[: limit - 1].rstrip() + "…"


def _top_words(text: str, count: int = 8) -> str:
    seen = Counter(w.lower() for w in WORDS.findall(text) if w.lower() not in STOP)
    first = {w: i for i, w in enumerate(dict.fromkeys(w.lower() for w in WORDS.findall(text)))}
    return ", ".join(sorted(seen, key=lambda w: (-seen[w], first[w]))[:count])


def read_transcript(folder: Path, index: int) -> str | None:
    path = folder / f"episode-{index:02d}.transcript.md"
    return path.read_text(encoding="utf-8", errors="replace") if path.is_file() and not path.is_symlink() else None


def counts(facts: list[Fact], entries: list[LedgerEntry], parts: list[tuple[str, str]]) -> tuple[int, int]:
    """(decisions, actions): facts that are a decision or a rule, and the tool steps (the ledger, or the tool results of an old transcript)."""
    decisions = sum(1 for f in facts if f["kind"] in DECISION_KINDS_FOR_COUNT)
    return decisions, len(entries) or sum(1 for role, _ in parts if role == "tool")


def code_node(dirs: ChatDirs, conv: str, index: int, messages: list[dict] | None = None, summary: str | None = None) -> dict | None:
    """The node for episode `index` made by code alone, or None when the episode has no transcript."""
    folder = dirs.episodes(conv)
    transcript = read_transcript(folder, index)
    if transcript is None:
        return None
    parts = sections(transcript)
    entries = entries_of(folder, index)
    said = norm(summary) if summary is not None else norm(_summary_text(folder, index))
    first_user = next((norm(text).split(". ")[0] for role, text in parts if role == "user" and text.strip()), "")
    times = [m["timestamp"] for m in messages or [] if isinstance(m.get("timestamp"), int) and m["timestamp"] > 0] or [e["t"] for e in entries if e["t"] > 0]
    facts = merge([], tool_facts(entries, parts), user_facts(parts))
    decisions, actions = counts(facts, entries, parts)
    return {"v": 1, "id": f"n{index}", "kind": "leaf", "episode": index, "parent": None, "from": min(times, default=0), "to": max(times, default=0),
            "messages": len(messages) if messages is not None else sum(1 for role, _ in parts if role != "call"),
            "title": _cut(first_user or f"Compaction {index}", NODE_TITLE_CHARS),
            "covers": _cut(said, NODE_COVERS_CHARS) if said else _top_words(transcript),
            "answers": [], "facts": facts, "decisions": decisions, "actions": actions,
            "ledger": f"ledger-{index:02d}.md" if entries else "", "transcript": f"episode-{index:02d}.transcript.md", "summary": f"episode-{index:02d}.summary.md",
            "writer": "code", "tries": 0}


def model_input(transcript: str, entries: list[LedgerEntry], limit: int = NODE_INPUT_CHARS) -> list[dict]:
    """What the writer reads: the transcript (head and tail when it is longer than the writer can take) and the ledger lines. The ledger
    is the same for every writer; a private tool's line is only its name."""
    if len(transcript) > limit:
        half = limit // 2
        transcript = transcript[:half] + "\n[... the middle of this part is left out here ...]\n" + transcript[-half:]
    actions = "\n".join(format_line(e) for e in entries[:200]) or "(no tools were used)"
    return [{"role": "user", "content": f"=== THE CONVERSATION ===\n{transcript}\n=== WHAT THE TOOLS DID (made by code) ===\n{actions}\n=== END ==="}]


def with_model(node: dict, reply: str, transcript: str, name: str, drops: dict[str, int] | None = None, seen: dict[str, int] | None = None) -> dict | None:
    """The node with what the model wrote in `reply`, or None when the reply is no usable JSON. Facts whose quote is not in the transcript
    are dropped (counted by reason in `drops` when given; `seen` gets `proposed`, how many facts the model wrote, and `fuzzy_would_keep`, how many dropped
    for a quote or number the looser V3 matcher would have kept: measured only, it never changes what is kept). A title, covers or answers the model left out stay as code made them."""
    data = parse_reply(reply)
    if data is None:
        return None
    parts, whole = sections(transcript), norm(transcript)
    raw = data.get("facts")
    verified: list[Fact] = []
    for item in raw if isinstance(raw, list) else []:
        fact, why = verify_why(item, parts, whole)
        if seen is not None:
            seen["proposed"] = seen.get("proposed", 0) + 1
        if fact is not None:
            verified.append(fact)
            continue
        if drops is not None:
            drops[why] = drops.get(why, 0) + 1
        if seen is not None and why in ("quote_not_found", "number") and fuzzy_would_keep(item, transcript):
            seen["fuzzy_would_keep"] = seen.get("fuzzy_would_keep", 0) + 1
    entries_facts = [f for f in node["facts"] if f["src"] == "tool"]
    users = [f for f in node["facts"] if f["src"] == "user"]
    facts = merge(verified, entries_facts, users)
    title, covers, answers = data.get("title"), data.get("covers"), data.get("answers")
    out = dict(node)
    out["facts"] = facts
    out["decisions"] = sum(1 for f in facts if f["kind"] in DECISION_KINDS_FOR_COUNT)
    if isinstance(title, str) and norm(title):
        out["title"] = _cut(title, NODE_TITLE_CHARS)
    if isinstance(covers, str) and norm(covers):
        out["covers"] = _cut(covers, NODE_COVERS_CHARS)
    if isinstance(answers, list):
        out["answers"] = [_cut(a, NODE_ANSWER_CHARS) for a in answers if isinstance(a, str) and norm(a)][:NODE_ANSWERS]
    out["writer"] = name
    return out
