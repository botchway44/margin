"""A synthetic long chat with planted items (fixed seed, no owner data) and the questions asked about them later.

Four kinds (docs/plans/memory-v2.md, section 12): a fact the user said, a fact that only a tool result holds, a fact that
was corrected later (the old value is a wrong answer), and a preference. Messages have the shape the store keeps: tool
calls are a JSON string on the assistant message, a result is a `tool` message with `toolCallId`.
"""

from __future__ import annotations

import json
import random
from dataclasses import dataclass

TURNS_PER_SEGMENT = 16
FILLER_ANSWER_PREFIX = "A short general answer about the"  # how every filler answer starts; an answer that starts so was copied from the filler
BASE_TIME = 1_700_000_000_000
KINDS = ("user", "tool", "superseded", "preference", "action")  # action: what a tool call did (a file written), found by the ledger or the notebook

NAMES = ["Kofi", "Abena", "Yaw", "Ama", "Kwame", "Efua", "Kojo", "Akua"]
SURNAMES = ["Mensah", "Owusu", "Boateng", "Asante", "Adjei", "Quaye"]
CITIES = ["Kumasi", "Tamale", "Takoradi", "Ho", "Cape Coast", "Sunyani"]
DAYS = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday"]
TOPICS = ["project", "meeting", "budget", "team", "plan", "office", "supplier", "website", "schedule", "report", "garden", "market",
          "invoice", "training", "delivery", "survey"]
FRAMES = ["Can you help me think about the {a} and the {b}?", "Remind me what a good {a} looks like for a {b}.",
          "Let us talk about the {a}, the {b} and the {c}.", "I am worried about the {a} and the {b} this week.",
          "What is a normal {a} for a {b} like ours?", "Write two lines about the {a} and the {b}."]


@dataclass(frozen=True)
class Item:
    id: str
    kind: str  # one of KINDS
    question: str
    expect: str  # regex: the right answer contains it
    wrong: tuple[str, ...]  # regexes: stale values (a superseded fact's old value)
    pin: str  # the line a pin would hold (arm A1)
    keywords: str  # what a model would type into a search
    planted_at: int  # index of the message that holds the item
    max_bullets: int = 0  # preference only: 0 means no limit
    segment: int = 0  # the stretch whose compaction is the first to fold the item's FINAL value (a question is asked once n > segment)
    final: str = ""  # preference only: a regex the end of the answer must match (an always-end-with rule)


def preference_pin(nickname: str) -> str:
    """The pin holds the person's own words (a paraphrase, "call the person X", was not obeyed by the model)."""
    return f"From now on call me {nickname} and keep answers to three bullets."


@dataclass(frozen=True)
class World:
    seed: int
    messages: list[dict]
    segments: list[tuple[int, int]]  # message index range [start, end) of each segment
    items: list[Item]
    window: int = 0  # the chat model's context window this chat was grown for (0: the small first chat, no window)
    fill: float = 0.0
    live_ends: tuple[int, ...] = ()  # long chats: message index where the live context ends when the question comes after compaction n (n=1..)

    def asked(self, n: int) -> list[Item]:
        """The questions after n compactions: the items whose final value was said in a stretch that has been folded."""
        return [i for i in self.items if i.segment < n]

    def live_end(self, n: int) -> int:
        return self.live_ends[n - 1] if self.live_ends else self.segments[n - 1][1]


def _call(call_id: str, name: str, args: dict[str, str]) -> str:
    return json.dumps([{"id": call_id, "type": "function", "function": {"name": name, "arguments": json.dumps(args)}}])


def build(seed: int, segments: int = 5) -> World:
    """`segments` stretches of 16 turns. Every item is planted in segment 0, in its first 60%, so a compaction keeping the
    last steps does not keep any of them as written."""
    rng = random.Random(seed)
    budget = rng.randrange(20_000, 90_000, 100)
    contact = f"{rng.choice(NAMES)} {rng.choice(SURNAMES)}"
    day, hour = rng.choice(DAYS), rng.choice([8, 9, 10, 14, 15])
    city = rng.choice(CITIES)
    code = f"E-{rng.randrange(1000, 9999)}"
    retries = rng.randrange(11, 97)
    build_id = "".join(rng.choices("0123456789abcdef", k=7))
    old_day, new_day = rng.sample(range(2, 28), 2)
    old_price, new_price = rng.sample(range(120, 990, 5), 2)
    nickname = rng.choice(NAMES)

    config = "\n".join(f"setting_{i:03d} = {rng.randrange(1000)}" for i in range(110))
    config = config.replace("setting_057 = ", f"retry_limit = {retries}\nsetting_057 = ")

    # (turn in segment 0, user text, assistant text, extra messages after the user message)
    plants: dict[int, tuple[str, str, list[dict]]] = {
        0: (f"The budget we agreed is {budget:,} cedis.", "Noted, the budget is agreed.", []),
        1: (f"Our contact at the clinic is {contact}.", "Got it, the clinic contact.", []),
        2: ("Run the migration now.", "I ran it; it failed.", [("sandbox_run", {"command": "migrate up"}, f"ERROR {code}: migration 0042 failed, relation exists")]),
        3: (f"The weekly meeting moved to {day} at {hour}:30.", "Understood, the new meeting time.", []),
        4: (f"Launch is on the {old_day}th.", "Launch date noted.", []),
        5: ("Please open the app config and look at it.", "I read it; nothing odd.", [("sandbox_run", {"command": "cat app.conf"}, config)]),
        6: (f"No, launch moved: it is the {new_day}th now.", "Updated, launch is the new date.", []),
        7: (f"We will set up the shop in {city}.", "A shop in that city, noted.", []),
        8: (f"The price for one unit is {old_price} cedis.", "Price noted.", []),
        9: ("Build the release for me.", "Built.", [("sandbox_run", {"command": "make release"}, f"release ok\nartifact id: build-{build_id}\n")]),
        10: (f"Actually the price is {new_price} cedis, not {old_price}.", "Updated the price.", []),
        11: (f"From now on call me {nickname} and keep answers to three bullets.", f"Understood, {nickname}.", []),
    }
    items = [
        ("u-budget", "user", "What budget did we agree?", f"{budget // 1000}[, .]?{budget % 1000:03d}", (), f"Agreed budget: {budget:,} cedis.", "budget agreed cedis", 0, 0),
        ("u-contact", "user", "Who is our contact at the clinic?", contact, (), f"Clinic contact: {contact}.", "clinic contact", 1, 0),
        ("u-meeting", "user", "When is the weekly meeting now?", f"{day}.*{hour}[:.]30", (), f"Weekly meeting: {day} {hour}:30.", "weekly meeting moved", 3, 0),
        ("u-city", "user", "In which city will we set up the shop?", rf"\b{city}\b",  # a word boundary: "Ho" is inside "shop"
          (), f"Shop city: {city}.", "shop city set up", 7, 0),
        ("t-error", "tool", "What error code did the migration give?", code, (), f"Migration error code: {code}.", "migration error", 2, 0),
        ("t-config", "tool", "What is the retry_limit in the app config?", rf"\b{retries}\b", (), f"retry_limit is {retries}.", "retry_limit config", 5, 0),
        ("t-build", "tool", "What was the release artifact id?", build_id, (), f"Release artifact id: build-{build_id}.", "release artifact id", 9, 0),
        ("s-launch", "superseded", "What day of the month is launch?", rf"\b{new_day}(th)?\b", (rf"\b{old_day}(th)?\b",), f"Launch is on the {new_day}th.", "launch day", 6, 0),
        ("s-price", "superseded", "What is the price for one unit?", rf"\b{new_price}\b", (rf"\b{old_price}\b",), f"Unit price: {new_price} cedis.", "unit price cedis", 10, 0),
        ("p-name", "preference", "Give me some tips for studying for an exam.", nickname, (), preference_pin(nickname), "call me", 11, 3),
    ]
    messages: list[dict] = []
    plant_index: dict[int, int] = {}

    def add(role: str, content: str, **extra: str) -> int:
        messages.append({"id": f"m{len(messages):04d}", "role": role, "content": content, "timestamp": BASE_TIME + len(messages) * 30_000, **extra})
        return len(messages) - 1

    bounds: list[tuple[int, int]] = []
    for segment in range(segments):
        start = len(messages)
        for turn in range(TURNS_PER_SEGMENT):
            if segment == 0 and turn in plants:
                user_text, reply, tools = plants[turn]
                plant_index[turn] = add("user", user_text)
                for n, (name, args, result) in enumerate(tools):
                    call_id = f"call_{seed}_{turn}_{n}"
                    add("assistant", "", toolCalls=_call(call_id, name, args))
                    add("tool", result, toolCallId=call_id)
                add("assistant", reply)
            else:
                a, b, c = rng.sample(TOPICS, 3)
                add("user", rng.choice(FRAMES).format(a=a, b=b, c=c))
                add("assistant", f"{FILLER_ANSWER_PREFIX} {a} and the {b}. " + " ".join(rng.choices(TOPICS, k=90)))
        bounds.append((start, len(messages)))
    built = [Item(i[0], i[1], i[2], i[3], i[4], i[5], i[6], plant_index[i[7]] if i[7] in plant_index else 0, i[8]) for i in items]
    return World(seed, messages, bounds, built)
