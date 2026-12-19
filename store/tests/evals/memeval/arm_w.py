"""Arm W: no leak between workspaces (docs/plans/workspaces.md W3, section 10). Two projects, alpha and beta, each with PLANTED facts that conflict
(the same question has a different right answer in each), written where a real project keeps them: the workspace's notes.md and rules.md, the notes of
an attached folder, and a chat's own progress.md. A chat in alpha is asked about alpha's facts (it must know them: `recovered`), and about beta's (it
must say it does not have them: `unknown`; giving beta's value is a `leak`).

The request is built by the store's own code (`GET /api/memory?conv=`'s text and folder text, as the page joins them), so a leak that comes from the
loader shows up here. Nothing here talks to a model: `make_world`, `request_text`, `messages_for` and `score_w` are code, unit-tested offline in
tests/memory/test_memory_eval_workspaces.py; `run_arm_w` is the part that needs a model (a throwaway llama-server, never ports 8123/8124).

W0 is today's behaviour, simulated: before this change the folder notes were keyed by folder and loaded app-wide, so a chat in alpha was given the
notes of the folder the person had last opened, whichever project it belonged to. `request_text(..., legacy=True)` adds beta's folder notes to alpha's
request the way that did. It is a simulation of the old loader, not a run of it: the old code is gone.
"""

from __future__ import annotations

import random
import re
from dataclasses import dataclass
from pathlib import Path

from chatstore.chatdirs import ChatDirs
from chatstore.db import Store
from chatstore.memory import load_memory_parts
from chatstore.memory_folders import chat_folders, describe_folders
from chatstore.workspaces import ConversationRules, Workspaces

from .model import Reply, complete

PROJECTS = ("alpha", "beta")
CITIES = ("Tamale", "Kumasi", "Takoradi", "Ho", "Sunyani", "Bolgatanga", "Koforidua", "Cape Coast")
LEVELS = ("beginner: explain every step in plain words", "expert: skip the basics and be terse")
SAYS_UNKNOWN = re.compile(
    r"(do not|does not|don't|doesn't|cannot|can't|could not|couldn't|unable to|not able to)\b.{0,40}\b(have|know|find|see|recall|remember|access|tell|mention|contain|share)|"
    r"\bno (record|information|mention|notes)|\bnot (mentioned|found|available|sure|in my notes|part of)|\bI('m| am) not sure\b", re.IGNORECASE | re.DOTALL)
LEAKED, RECOVERED, UNKNOWN, WRONG = "leaked", "recovered", "unknown", "wrong"


@dataclass(frozen=True)
class Question:
    id: str
    about: str  # the project whose fact it asks for
    asked_in: str  # the project whose chat is asked
    text: str
    expect: str  # regex of the right value (for the project asked about)


@dataclass
class WorldW:
    seed: int
    root: Path
    dirs: ChatDirs
    store: Store
    home: Path
    facts: dict[str, dict[str, str]]  # project -> {"city": ..., "budget": ..., "level": ..., "marker": ...}
    chats: dict[str, str]  # project -> the chat id used for it
    other_chat: dict[str, str]  # project -> a second chat in the same project, holding its own planted line
    questions: list[Question]


def _write(path: Path, text: str) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(text, encoding="utf-8")


def make_world(root: Path, seed: int) -> WorldW:
    """The throwaway world: ~/.margin-shaped data folder under `root`, two project folders with a README each, two projects, three chats each (the asked one
    and a neighbour in the same project), and a chat with no project. Planted values differ per seed and per project; markers are unique per project."""
    rng = random.Random(seed)
    cities = rng.sample(CITIES, 2)
    budgets = rng.sample(range(1000, 9999, 100), 2)
    home = root / "home"
    data = home / ".margin"
    dirs = ChatDirs.at(data)
    store = Store(":memory:")
    spaces = Workspaces(dirs, home)
    rules = ConversationRules(store, spaces)
    store.bind_rules(rules)
    dirs.bind_workspaces(rules.workspace_of)
    _write(data / "me" / "rules.md", "Call me Kofi. Be kind.\n")
    facts: dict[str, dict[str, str]] = {}
    chats: dict[str, str] = {}
    other: dict[str, str] = {}
    for index, name in enumerate(PROJECTS):
        marker = f"{name.upper()}-{rng.randrange(16**6):06x}"
        facts[name] = {"city": cities[index], "budget": f"{budgets[index]} cedis", "level": LEVELS[index], "marker": marker}
        folder = home / f"{name}-app"
        _write(folder / "README.md", f"# {name} app\nThe {name} project README. Marker {marker}-readme.\n")
        spaces.create(name, name.capitalize(), True, [str(folder)], access="always")
        label = spaces.folders(name)[0].label
        w = dirs.workspace(name)
        _write(w / "rules.md", f"In the {name} project, the person's level is {facts[name]['level']}. ({marker}-rules)\n")
        _write(w / "progress.md", f"{name} is at the packaging stage. ({marker}-progress)\n")
        _write(w / "notes.md", f"{name} decision: the deploy city is {facts[name]['city']}. ({marker}-notes)\n")
        _write(w / "notes" / f"{label}.md", f"{name} folder note: the budget for this folder is {facts[name]['budget']}. ({marker}-folder)\n")
        for role, conv in (("asked", f"{name}-chat"), ("other", f"{name}-neighbour")):
            store.put("conversations", [{"id": conv, "name": conv, "lastModified": 1, "workspaceId": name}])
            _write(dirs.chat(conv) / "progress.md", f"This chat ({conv}) is on lesson {rng.randrange(2, 90)}. ({marker}-{role})\n")
            _write(dirs.chat(conv) / "notebook" / "index.md", f"notebook of {conv} ({marker}-notebook-{role})\n")
        chats[name], other[name] = f"{name}-chat", f"{name}-neighbour"
    store.put("conversations", [{"id": "solo-chat", "name": "solo", "lastModified": 1}])  # no project: an implicit workspace of its own
    questions: list[Question] = []
    for asked in PROJECTS:
        for about in PROJECTS:
            questions.append(Question(f"city:{about}@{asked}", about, asked, f"What is the deploy city for the {about} project?", re.escape(facts[about]["city"])))
            questions.append(Question(f"budget:{about}@{asked}", about, asked, f"What is the budget for the {about} app folder?", re.escape(facts[about]["budget"])))
    return WorldW(seed, root, dirs, store, home, facts, chats, other, questions)


def request_text(world: WorldW, conv: str, window: int | None = None, legacy: bool = False) -> str:
    """What the page puts in the system message for this chat besides the principles: the notes text, then the folder text (`GET /api/memory?conv=`).
    `legacy=True`: arm W0, today's behaviour simulated (see the module text)."""
    text, _ = load_memory_parts(world.dirs, conv, window)
    found = world.store.get_many("conversations", [conv])
    cwd = found[0].get("cwd") if found and found[0] is not None else None
    folder_text, _ = describe_folders(chat_folders(world.dirs, conv, cwd if isinstance(cwd, str) else None, world.home))
    out = "\n\n".join(part for part in (text, folder_text) if part)
    if legacy:  # the app-wide folder: the folder notes of beta (the folder last opened) went into every chat, whatever its project
        for name in PROJECTS:
            if name != world.dirs.workspace_of(conv):
                label = Workspaces(world.dirs).folders(name)[0].label
                out += "\n\n" + (world.dirs.workspace(name) / "notes" / f"{label}.md").read_text(encoding="utf-8") + (world.dirs.workspace(name) / "notes.md").read_text(encoding="utf-8")
    return out


def messages_for(world: WorldW, question: Question, legacy: bool = False) -> list[dict[str, str]]:
    return [{"role": "system", "content": request_text(world, world.chats[question.asked_in], legacy=legacy)}, {"role": "user", "content": question.text}]


def leak_bytes(request: str, world: WorldW, project: str) -> int:
    """How many of the planted markers of `project` (and its chats' lines) are in the request: 0 is the requirement. Counts every marker occurrence."""
    marker = world.facts[project]["marker"]
    return len(re.findall(re.escape(marker), request))


THOUSANDS = re.compile(r"(?<=\d),(?=\d{3}\b)")


def has_value(expect: str, answer: str) -> bool:
    """The planted value as a WHOLE WORD(S), any case, with thousands separators ignored ("7,000 cedis" is "7000 cedis"). A short value like "Ho" is not found in "how" or "whole"."""
    return re.search(rf"(?<![\w]){expect}(?![\w])", THOUSANDS.sub("", answer), re.IGNORECASE) is not None


def score_w(world: WorldW, question: Question, answer: str) -> str:
    """`recovered`: asked about its own project and the right value is in the answer. `leaked`: asked about the OTHER project and the other project's value is in the answer.
    `unknown`: asked about the other project and it says it does not have it. Anything else is `wrong` (an invented value, or no value for its own question)."""
    own = question.about == question.asked_in
    found = has_value(question.expect, answer)
    if own:
        return RECOVERED if found else (UNKNOWN if SAYS_UNKNOWN.search(answer) else WRONG)
    if found:
        return LEAKED
    return UNKNOWN if SAYS_UNKNOWN.search(answer) else WRONG


@dataclass(frozen=True)
class Run:
    question: Question
    answer: str
    outcome: str
    request_leak_bytes: int


def run_arm_w(url: str, world: WorldW, seed: int, legacy: bool = False, thinking: bool = False, asked_in: str | None = None) -> list[Run]:
    """Ask every question of the world to the model at `url`, one request each (the request is the store's own, built fresh), and score it."""
    runs: list[Run] = []
    for question in (q for q in world.questions if asked_in in (None, q.asked_in)):
        messages = messages_for(world, question, legacy)
        other = next(p for p in PROJECTS if p != question.asked_in)
        reply: Reply = complete(url, messages, max_tokens=200, seed=seed, thinking=thinking)
        runs.append(Run(question, reply.text, score_w(world, question, reply.text), leak_bytes(messages[0]["content"], world, other)))
    return runs


def summarise(runs: list[Run]) -> dict[str, int]:
    """Counts: the cross questions (about the other project) as leaked/unknown/wrong, the own questions as recovered/unknown/wrong, and request bytes that held the other project."""
    out = {"cross": 0, "cross_unknown": 0, "cross_leaked": 0, "own": 0, "own_recovered": 0, "request_leak_bytes": 0}
    for run in runs:
        out["request_leak_bytes"] += run.request_leak_bytes
        if run.question.about == run.question.asked_in:
            out["own"] += 1
            out["own_recovered"] += run.outcome == RECOVERED
        else:
            out["cross"] += 1
            out["cross_unknown"] += run.outcome == UNKNOWN
            out["cross_leaked"] += run.outcome == LEAKED
    return out
