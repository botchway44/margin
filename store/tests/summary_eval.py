"""Measurement, not a test (not run by pytest): does the REAL small summary model finish a summary, and keep the facts?

    cd store && uv run python tests/summary_eval.py [--chats 10] [--old path/to/old_summarize.py] [--model path.gguf]

Builds throwaway synthetic chats (fixed seed, no owner data), 10 planted facts each (names, numbers, decisions) among
long filler turns, then asks the small model for a compaction summary exactly as the store does (the same default prompt
the app sends). Counts summaries that finished (no fallback, no truncation) and planted facts that survive.
Starts its own llama-server on a free port and stops it at the end. Never touches the live store or ports.
"""

from __future__ import annotations

import argparse
import importlib.util
import os
import random
import re
import sys
import tempfile
import time
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "src"))

from chatstore.ondemand import OnDemandServer  # noqa: E402

DEFAULT_MODEL = Path.home() / ".lmstudio/models/unsloth/gemma-4-E4B-it-GGUF/gemma-4-E4B-it-Q3_K_S.gguf"
PROMPT_FILE = Path(__file__).resolve().parents[2] / "ui/apps/chat/src/lib/constants/compaction.constants.ts"

NAMES = ["Ngozi Adebayo", "Tomasz Wierzbicki", "Akosua Mensah", "Lindiwe Dlamini", "Haruto Sakamoto", "Pilar Echeverria"]
TOPICS = ["the greenhouse irrigation schedule", "a bakery's supplier contracts", "a wedding seating plan", "the school bus routes",
          "a bicycle repair workshop", "the village library catalogue", "a choir rehearsal calendar", "the harbour tide tables"]
SENTENCES = [
    "We went back and forth on the wording, and the first draft was too long, so we trimmed the second paragraph.",
    "There are a few open questions about timing, and nobody wanted to commit before checking the calendar.",
    "The earlier version had a different layout, but the new one reads better on a small screen.",
    "I compared three options, wrote down the pros and cons, and the middle one looked the most sensible.",
    "A neighbour offered to help on Saturday, though the weather forecast was not great for that day.",
    "The list keeps growing, so it is worth grouping the items by who is responsible for each one.",
    "Prices moved a little last month, which changes the rough estimate we made at the start.",
    "Someone suggested a simpler approach, but it would leave out the edge cases we care about.",
]


def facts_for(rng: random.Random, i: int) -> list[tuple[str, str]]:
    """(line said by the person, text that must survive in the summary)."""
    n = rng.sample(NAMES, 4)
    nums = [rng.randint(1100, 98000) for _ in range(4)]
    return [
        (f"My project lead is {n[0]} and she approves every change.", n[0]),
        (f"The contact for deliveries is {n[1]}, please remember that.", n[1]),
        (f"The reviewer for chapter {i + 2} is {n[2]}.", n[2]),
        (f"Our mentor from the old team is {n[3]}.", n[3]),
        (f"The budget we agreed is {nums[0]:,} cedis.", f"{nums[0]}"),
        (f"Order reference {nums[1]} must be quoted on every invoice.", f"{nums[1]}"),
        (f"We expect {nums[2]} visitors in the first week.", f"{nums[2]}"),
        (f"The deposit was {nums[3]:,} cedis, paid already.", f"{nums[3]}"),
        ("We decided to use PostgreSQL instead of MongoDB for the orders.", "postgresql"),
        ("We decided the launch is on the 14th, not the 21st, and that is final.", "14th"),
    ]


def make_chat(seed: int, turns: int = 90) -> tuple[list[dict], list[tuple[str, str]]]:
    rng = random.Random(seed)
    facts = facts_for(rng, seed)
    slots = set(rng.sample(range(2, turns - 2), len(facts)))
    it = iter(facts)
    messages: list[dict] = []
    for t in range(turns):
        topic = rng.choice(TOPICS)
        filler = " ".join(rng.choices(SENTENCES, k=rng.randint(4, 7)))
        user = f"About {topic}: {filler}"
        if t in slots:
            user = f"{next(it)[0]} {user}"
        messages.append({"role": "user", "content": user})
        messages.append({"role": "assistant", "content": f"Understood. On {topic}: " + " ".join(rng.choices(SENTENCES, k=rng.randint(5, 9)))})
    return messages, facts


def default_prompt() -> str:
    text = PROMPT_FILE.read_text(encoding="utf-8")
    m = re.search(r"DEFAULT_PROMPT:\s*\n?\s*'((?:[^'\\]|\\.)*)'", text)
    assert m, "could not find DEFAULT_PROMPT"
    return m.group(1).replace("\\'", "'")


def survives(fact: str, summary: str) -> bool:
    return fact.lower() in summary.lower().replace(",", "")


def load(path: Path | None):
    if path is None:
        from chatstore import summarize as module
        return module
    spec = importlib.util.spec_from_file_location("summarize_old", path)
    module = importlib.util.module_from_spec(spec)
    sys.modules["summarize_old"] = module
    sys.modules["summarize_old"].__package__ = "chatstore"
    spec.loader.exec_module(module)
    return module


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--chats", type=int, default=10)
    ap.add_argument("--old", type=Path)
    ap.add_argument("--model", type=Path, default=DEFAULT_MODEL)
    ap.add_argument("--turns", type=int, default=90)
    args = ap.parse_args()
    module = load(args.old)
    prompt = default_prompt()
    binary = "/opt/homebrew/bin/llama-server"
    with tempfile.TemporaryDirectory() as tmp:
        server = OnDemandServer(binary, str(args.model), idle_seconds=5, log_path=Path(tmp) / "model.log", pid_path=Path(tmp) / "pid")
        done = kept = total = 0
        try:
            for seed in range(args.chats):
                messages, facts = make_chat(seed, args.turns)
                started = time.monotonic()
                with server.use() as url:
                    real = 0
                    try:
                        result = module.summarize(url, messages, prompt)
                        text, status, real = result.text, "complete", result.prompt_tokens
                    except module.SummaryTruncated as error:
                        text, status = "", f"FALLBACK ({error})"
                found = [f for _, f in facts if survives(f, text)]
                done += status == "complete"
                kept += len(found)
                total += len(facts)
                print(f"chat {seed}: {status}; prompt {real} tok; "
                      f"{len(text.split())} words; facts {len(found)}/{len(facts)}; {time.monotonic() - started:.0f}s", flush=True)
        finally:
            server.close()
        print(f"\nSUMMARY: complete {done}/{args.chats}; facts kept {kept}/{total} (counted over all chats, a fallback keeps none)")


if __name__ == "__main__":
    main()
