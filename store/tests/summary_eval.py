"""Measurement, not a test (not run by pytest): does the REAL small summary model finish a summary, and keep the facts?

    cd store && uv run python tests/summary_eval.py [--sizes 30,60,100] [--chats 3] [--repeats 3] [--compactions] [--old path/to/old_summarize.py]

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


def run_one(module, server, messages, prompt):
    """(text, status, prompt tokens). status is "complete" or "FALLBACK ..." (the store would use the chat model)."""
    with server.use() as url:
        try:
            result = module.summarize(url, messages, prompt)
            return result.text, "complete", result.prompt_tokens
        except (module.SummaryTruncated, module.SummaryUnavailable) as error:
            return "", f"FALLBACK ({error})", 0


def compaction_rounds(module, server, prompt: str, seed: int, rounds: int = 4, turns: int = 60) -> tuple[int, int]:
    """Plant 10 facts across the new turns of `rounds` compactions. Each round summarizes the earlier notes plus the new
    turns (as the app does). Returns (facts surviving in the last notes, facts planted)."""
    messages, facts = make_chat(seed, turns)
    step = len(messages) // rounds
    notes = ""
    for r in range(rounds):
        chunk = messages[r * step:(r + 1) * step if r < rounds - 1 else len(messages)]
        head = [{"role": "user", "content": f"Notes so far, keep them word for word:\n{notes}"}] if notes else []
        text, status, _ = run_one(module, server, head + chunk, prompt)
        if status != "complete":
            return 0, len(facts)  # a fallback is not the small model finishing: nothing counted
        notes = text
    return sum(survives(f, notes) for _, f in facts), len(facts)


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--sizes", default="30,60,100", help="chat sizes in turn pairs")
    ap.add_argument("--chats", type=int, default=3, help="chats per size")
    ap.add_argument("--repeats", type=int, default=3)
    ap.add_argument("--compactions", action="store_true", help="also run the 4-compaction fact check")
    ap.add_argument("--old", type=Path)
    ap.add_argument("--model", type=Path, default=DEFAULT_MODEL)
    ap.add_argument("--context", type=int, default=0, help="window to start the model with (default: the store's own); a smaller one saves RAM")
    ap.add_argument("--binary", default="/opt/homebrew/bin/llama-server")
    args = ap.parse_args()
    module = load(args.old)
    prompt = default_prompt()
    extra = None
    if args.context:
        module.SUMMARY_CONTEXT = args.context  # the limit helper must know the real window (the old module has no such name: harmless)
        extra = ("-c", str(args.context), "-np", "1", "-ngl", "99", "-fa", "on", "--jinja")
    sizes = [int(x) for x in args.sizes.split(",")]
    with tempfile.TemporaryDirectory() as tmp:
        server = OnDemandServer(args.binary, str(args.model), idle_seconds=600, log_path=Path(tmp) / "model.log", pid_path=Path(tmp) / "pid", extra_args=extra)
        try:
            for repeat in range(args.repeats):
                for turns in sizes:
                    done = 0
                    for c in range(args.chats):
                        seed = 1000 * repeat + 10 * turns + c
                        messages, facts = make_chat(seed, turns)
                        started = time.monotonic()
                        text, status, tokens = run_one(module, server, messages, prompt)
                        done += status == "complete"
                        kept = sum(survives(f, text) for _, f in facts)
                        print(f"RESULT repeat={repeat} turns={turns} chat={c} {status.split(' ')[0]} prompt_tok={tokens} facts={kept}/10 "
                              f"{time.monotonic() - started:.0f}s", flush=True)
                    print(f"FINISHED repeat={repeat} turns={turns} {done}/{args.chats}", flush=True)
                if args.compactions:
                    kept, total = compaction_rounds(module, server, prompt, seed=5000 + repeat)
                    print(f"COMPACT repeat={repeat} surviving={kept}/{total}", flush=True)
        finally:
            server.close()


if __name__ == "__main__":
    main()
