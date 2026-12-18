"""Filler for the long chat: ordinary turns and many tool steps whose output holds values that LOOK like the planted ones (other
error codes, other build ids, other `retry_limit` lines, other prices and contacts), so a model that matches on the shape of a
value, and not on what it was asked about, answers wrong. Fixed seed, no owner data, nothing secret-shaped."""

from __future__ import annotations

import json
import random
from collections.abc import Callable

from .world import DAYS, FILLER_ANSWER_PREFIX, FRAMES, NAMES, TOPICS

Add = Callable[..., int]  # add(role, content, **extra) -> message index
# people and towns of the filler are never the planted ones (the same shape, a different value), so a filler can never be a right answer
OTHER_SURNAMES = ["Amoako", "Darko", "Frimpong", "Lamptey", "Sarpong", "Wiredu"]
OTHER_CITIES = ["Koforidua", "Bolgatanga", "Wa", "Aflao", "Techiman"]
CONF_FILES = ["worker.conf", "cache.conf", "queue.conf", "proxy.conf", "mailer.conf"]
CSV_FILES = ["users.csv", "items.csv", "sessions.csv", "refunds.csv"]
THINGS = ["gadget", "kettle", "lamp", "chair", "fan", "mat"]
TARGETS = ["docs", "assets", "site", "images"]
OTHER_CHECKS = ["disk-quota", "dns-lookup", "cache-warm", "queue-depth"]  # never the check the long chat plants
FILLER_TOPICS = ["rainfall", "carpentry", "tailoring", "transport", "catering", "signage", "cleaning", "uniforms"]


def call_json(call_id: str, name: str, args: dict[str, str]) -> str:
    return json.dumps([{"id": call_id, "type": "function", "function": {"name": name, "arguments": json.dumps(args)}}])


def words(rng: random.Random, low: int, high: int) -> str:
    return " ".join(rng.choices(TOPICS, k=rng.randrange(low, high)))


def person(rng: random.Random) -> str:
    return f"{rng.choice(NAMES)} {rng.choice(OTHER_SURNAMES)}"


def hexid(rng: random.Random) -> str:
    return "".join(rng.choices("0123456789abcdef", k=7))


def chat_turn(rng: random.Random, add: Add) -> None:
    a, b, c = rng.sample(TOPICS, 3)
    add("user", rng.choice(FRAMES).format(a=a, b=b, c=c))
    add("assistant", f"{FILLER_ANSWER_PREFIX} {a} and the {b}. " + words(rng, 50, 120))


def _test_run(rng: random.Random) -> tuple[str, str, str, str]:
    topic = rng.choice(TOPICS)
    lines = [f"tests/test_{topic}.py::test_{rng.choice(TOPICS)} PASSED" for _ in range(rng.randrange(4, 9))]
    lines.insert(rng.randrange(len(lines)), f"tests/test_{topic}.py::test_{rng.choice(TOPICS)} FAILED - ERROR E-{rng.randrange(1000, 9999)}: timeout in the {topic} check")
    return "sandbox_run", "command", f"pytest -q tests/test_{topic}.py", "\n".join(lines) + f"\n1 failed, {len(lines) - 1} passed"


def _make(rng: random.Random) -> tuple[str, str, str, str]:
    target = rng.choice(TARGETS)
    return "sandbox_run", "command", f"make {target}", f"{target} ok\nartifact id: build-{hexid(rng)}\nsize {rng.randrange(100, 900)} KB\n"


def _conf(rng: random.Random) -> tuple[str, str, str, str]:
    name = rng.choice(CONF_FILES)
    rows = [f"setting_{i:03d} = {rng.randrange(1000)}" for i in range(rng.randrange(25, 60))]
    rows.insert(rng.randrange(len(rows)), f"retry_limit = {rng.randrange(11, 97)}")
    return "read_file", "path", name, "\n".join(rows)


def _count(rng: random.Random) -> tuple[str, str, str, str]:
    name = rng.choice(CSV_FILES)
    return "exec_shell_command", "command", f"wc -l {name}", f"  {rng.randrange(900, 90000)} {name}"


def _listing(rng: random.Random) -> tuple[str, str, str, str]:
    rows = [f"-rw-r--r--  1 user  staff  {rng.randrange(200, 90000):>6} Nov {rng.randrange(1, 28):>2} {rng.randrange(8, 18)}:{rng.randrange(10, 59)} {rng.choice(TOPICS)}-{rng.randrange(10, 99)}.txt" for _ in range(rng.randrange(8, 20))]
    return "exec_shell_command", "command", "ls -la", "\n".join(rows)


def _notes(rng: random.Random) -> tuple[str, str, str, str]:
    topic = rng.choice(FILLER_TOPICS)
    rows = [f"The price for one {rng.choice(THINGS)} is {rng.randrange(120, 990, 5)} cedis.", f"Our contact at the bank is {person(rng)}.",
            f"The review meeting is on {rng.choice(DAYS)} at {rng.randrange(8, 17)}:30.", f"The launch of the {rng.choice(TOPICS)} is on the {rng.randrange(2, 28)}th.",
            f"The shop in {rng.choice(OTHER_CITIES)} has {rng.randrange(3, 40)} shelves.", words(rng, 30, 70) + "."]
    rng.shuffle(rows)
    return "read_file", "path", f"notes/{topic}.txt", "\n".join(rows)


def _disk(rng: random.Random) -> tuple[str, str, str, str]:
    return "exec_shell_command", "command", "df -h", "\n".join(f"/dev/disk{i}  {rng.randrange(20, 900)}G  {rng.randrange(5, 99)}%  /vol{i}" for i in range(rng.randrange(2, 6)))


def _smoke(rng: random.Random) -> tuple[str, str, str, str]:
    done = rng.randrange(30, 60)
    return "sandbox_run", "command", f"./check_{rng.choice(FILLER_TOPICS)}.sh", f"{done} of {done + 1} checks passed\nFAILED: {rng.choice(OTHER_CHECKS)}"


TOOL_STEPS = (_test_run, _make, _conf, _count, _listing, _notes, _disk, _smoke)


def tool_turn(rng: random.Random, add: Add, call_id: str) -> None:
    """A user request, the tool call, its output, and a short reply (a step with a tool result, as the app keeps it)."""
    name, key, argument, output = rng.choice(TOOL_STEPS)(rng)
    add("user", rng.choice(["Please check this for me.", "Can you run that and tell me how it went?", "Take a look at it now.", "Go ahead and look."]))
    add("assistant", "", toolCalls=call_json(call_id, name, {key: argument}))
    add("tool", output, toolCallId=call_id)
    add("assistant", f"Done: I ran `{argument}`. " + words(rng, 8, 25) + ".")


def write_turn(rng: random.Random, add: Add, call_id: str) -> None:
    """The user asks to save notes; the assistant writes a file (the file name is only in the call, a later question about it
    can only be answered from the ledger or the notebook, never from the summary)."""
    topic = rng.choice(FILLER_TOPICS)
    add("user", f"Save the {topic} notes to a file.")
    add("assistant", "", toolCalls=call_json(call_id, "write_file", {"path": f"{topic}-{hexid(rng)[:4]}.md", "content": words(rng, 20, 50)}))
    add("tool", f"wrote {rng.randrange(300, 3000)} bytes", toolCallId=call_id)
    add("assistant", "Saved.")


def filler_group(rng: random.Random, add: Add, call_id: str) -> None:
    """One turn: mostly tool steps, some plain chat, now and then a file written."""
    roll = rng.random()
    if roll < 0.12:
        write_turn(rng, add, call_id)
    elif roll < 0.62:
        tool_turn(rng, add, call_id)
    else:
        chat_turn(rng, add)
