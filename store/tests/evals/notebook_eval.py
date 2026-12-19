"""Measurement, not a test (not run by pytest): does the notebook's search find the page a question is about?

    cd store && uv run python tests/evals/notebook_eval.py

A synthetic 40-turn chat (fixed seed) with 12 planted facts (names, numbers, decisions) among filler turns that
share a lot of vocabulary with the facts. For each fact a natural-language question is asked of the v1 search
(every word of the question must appear, as typed) and of the v2 search (BM25 ranking), and we count whether the
fact's page is first (top 1) or among the first three (top 3). No model is used anywhere.
"""

from __future__ import annotations

import random
import sys
import tempfile
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent / "helpers"))  # run by path: the helpers folder is not on the path yet (pytest gets it from pyproject.toml)

from repo_paths import SRC

sys.path.insert(0, str(SRC))

from chatstore.chatdirs import ChatDirs
from chatstore.notebook import Notebook

SEED = 20261206
TURNS = 40

# (the line the person says in the turn, the assistant's answer, the question asked later)
FACTS = [
    ("Our new dog is called Biscuit and Kofi picked the name.", "Biscuit is a lovely name for a dog.", "What is the name of the dog Kofi picked?"),
    ("The launch is set for 14 March, not the 21st.", "Noted: launch on 14 March.", "When is the launch happening?"),
    ("The budget for the website redesign is 8,400 cedis.", "Understood, the redesign budget is 8,400 cedis.", "How much money did we set aside for the redesign?"),
    ("We decided to use PostgreSQL instead of MongoDB for the orders service.", "PostgreSQL it is for orders.", "Which database did we choose for the orders service?"),
    ("My sister Abena lives in Kumasi and works as a nurse.", "That is a good job for Abena in Kumasi.", "Where does Abena live?"),
    ("The wifi password at the office is harmattan-2290.", "I will remember the office wifi password.", "What was the wifi password at the office?"),
    ("The supplier for the roof tiles is Tema Ceramics, contact Yaw Mensah.", "Tema Ceramics, Yaw Mensah, got it.", "Who is the contact at the roof tile supplier?"),
    ("We agreed the meeting moves to Thursdays at 9:30.", "Thursdays at 9:30 from now on.", "What time are the meetings now?"),
    ("The flight to Accra is booked on seat 23C, confirmation QX7LMR.", "Seat 23C, confirmation QX7LMR.", "What was the flight confirmation code?"),
    ("I decided against hiring a second contractor; we will train interns.", "Training interns instead of a second contractor.", "Did we decide to hire another contractor?"),
    ("The warehouse temperature must stay under 18 degrees.", "Keep the warehouse under 18 degrees.", "What temperature limit applies to the warehouse?"),
    ("Grandmother's recipe uses three cups of cassava flour and palm oil.", "Cassava flour, three cups, palm oil.", "How much cassava flour does the recipe need?"),
]

TOPICS = ["project", "meeting", "budget", "name", "number", "launch", "database", "office", "dog", "contractor", "recipe", "flight", "supplier",
          "website", "temperature", "warehouse", "team", "plan", "decision", "time", "money", "contact", "password", "city", "work"]
FRAMES = ["Can you help me think about the {a} and the {b}?", "Remind me what a good {a} looks like for a {b}.", "Let us talk about the {a}, the {b} and the {c}.",
          "I am worried about the {a} and the {b} this week.", "What is a normal {a} for a {b} like ours?", "Write two lines about the {a} and the {b}."]


def build() -> tuple[list[dict], dict[int, int]]:
    rng = random.Random(SEED)
    slots = sorted(rng.sample(range(TURNS), len(FACTS)))
    messages: list[dict] = []
    page_of: dict[int, int] = {}
    fact_at = dict(zip(slots, range(len(FACTS))))
    for turn in range(TURNS):
        if turn in fact_at:
            ask, answer, _ = FACTS[fact_at[turn]]
            page_of[fact_at[turn]] = turn + 1
        else:
            a, b, c = rng.sample(TOPICS, 3)
            ask = rng.choice(FRAMES).format(a=a, b=b, c=c)
            answer = f"A short general answer about the {a} and the {b}. " + " ".join(rng.choices(TOPICS, k=25))
        messages.append({"id": f"u{turn}", "role": "user", "content": ask, "timestamp": 1_700_000_000_000 + turn * 60_000})
        messages.append({"id": f"a{turn}", "role": "assistant", "content": answer, "timestamp": 1_700_000_030_000 + turn * 60_000})
    return messages, page_of


# What a model would more likely type into the tool: two or three keywords from the same question.
KEYWORDS = ["dog name Kofi", "launch March", "redesign cedis", "database orders", "Abena live", "wifi password", "roof tile contact",
            "meeting time", "flight confirmation", "contractor hire", "warehouse temperature", "cassava flour"]


def page_files(notebook: Notebook, conv: str) -> list[Path]:
    """The chat's page files, oldest first (`dirs.notebook` is where the notebook keeps them now; it moves an old folder there the first time)."""
    return sorted((notebook.dirs.notebook(conv) / "pages").glob("????.md"))


def v1_search(notebook: Notebook, conv: str, query: str, limit: int = 10) -> list[int]:
    """The v1 behaviour: pages that contain every word of the query as typed (any case)."""
    words = [w for w in query.lower().split() if w][:8]
    out = []
    for path in page_files(notebook, conv):
        if all(w in path.read_text(encoding="utf-8").lower() for w in words):
            out.append(int(path.stem))
    return out[:limit]


def main() -> None:
    messages, page_of = build()
    with tempfile.TemporaryDirectory() as home:
        notebook = Notebook(ChatDirs.at(Path(home)))
        notebook.sync("eval", messages)
        rows = []
        for i, (_, _, question) in enumerate(FACTS):
            want = page_of[i]
            v1 = v1_search(notebook, "eval", question)
            v2 = [f["page"] for f in notebook.search("eval", question)]
            rows.append((i + 1, want, v1, v2))
    print(f"{TURNS} turns, {len(FACTS)} planted facts, seed {SEED}\n")
    print("fact | page | v1 top1 top3 (found) | v2 top1 top3 (rank)")
    for n, want, v1, v2 in rows:
        v2_rank = v2.index(want) + 1 if want in v2 else None
        print(f"{n:>4} | {want:>4} | {'yes' if v1[:1] == [want] else 'no ':<3} {'yes' if want in v1[:3] else 'no ':<3} ({len(v1)} pages) | {'yes' if v2[:1] == [want] else 'no ':<3} {'yes' if want in v2[:3] else 'no ':<3} (rank {v2_rank})")
    total = len(rows)

    def t1(pick, k):
        return sum(1 for r in rows if r[1] in pick(r)[:k])

    for label, queries in (("questions", None), ("keywords", KEYWORDS)):
        if queries is None:
            continue
        with tempfile.TemporaryDirectory() as home:
            notebook = Notebook(ChatDirs.at(Path(home)))
            notebook.sync("eval", messages)
            k = [(page_of[i], v1_search(notebook, "eval", q), [f["page"] for f in notebook.search("eval", q)]) for i, q in enumerate(queries)]
        print(f"\n{label} (2-3 words): v1 top 1 = {sum(1 for w, a, _ in k if a[:1] == [w])}/{total}, top 3 = {sum(1 for w, a, _ in k if w in a[:3])}/{total}; "
              f"v2 top 1 = {sum(1 for w, _, b in k if b[:1] == [w])}/{total}, top 3 = {sum(1 for w, _, b in k if w in b[:3])}/{total}")
    print(f"\nfull questions: v1: top 1 = {t1(lambda r: r[2], 1)}/{total}, top 3 = {t1(lambda r: r[2], 3)}/{total}")
    print(f"v2: top 1 = {t1(lambda r: r[3], 1)}/{total}, top 3 = {t1(lambda r: r[3], 3)}/{total}")


if __name__ == "__main__":
    main()
