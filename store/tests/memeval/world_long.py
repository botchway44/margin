"""The harder chat (harness v2, docs/plans/memory-v2.md section 12.0): grown to a share of the chat model's context window with many
filler tool steps, planted items in every stretch, distractors with similar values, and compactions fired by the REAL rule
(`COMPACTION.AUTO_THRESHOLD`: compact before a send once the chat would use 70% of the window). One chat, four compactions; the
arm at N compactions is asked on that chat as it stood after compaction N, with the live messages after it filling the window to
`fill` (the app would compact again at 70%; the harness lets the window fill so the pressure is measured, see the report)."""

from __future__ import annotations

import random
from collections.abc import Callable
from dataclasses import dataclass
from pathlib import Path

from . import compaction as cp
from .tokens import message_tokens, request_tokens
from .fillers import FILLER_TOPICS, call_json, filler_group, hexid
from .world import (BASE_TIME, CITIES, DAYS, NAMES, SURNAMES, Item, World, preference_pin)

COMPACTIONS = 4
KEPT_RESERVE = 4400  # the kept steps are up to 3,000 of the app's tokens (10,500 characters), 3,500 of the model's at 3 characters per token; plus a margin
STAND_IN_SUMMARY = " ".join(["summary"] * 330)  # 2,600 characters, about 580 tokens: the real summaries were 240 to 320 words, 450 to 650 tokens (the frame was 814 / 1388 / 1827 / 2169 tokens at N=1..4)
LEDGER_TOPICS = ["harvest", "permits", "tender", "onboarding"]  # one per stretch; filler never saves notes on these
SUPPLIERS = ["Adwoa Traders", "Nsiah Supplies", "Gyamfi Hardware", "Poku Textiles", "Danso Foods", "Tetteh Paper"]
CHECKS = ["cart-total", "search-index", "email-send", "profile-save", "report-export", "login-timeout", "upload-limit", "invoice-pdf"]
SIGNS = ["Akwaaba", "Medaase", "Ayekoo"]


@dataclass
class Event:
    segment: int
    at: float  # share of the stretch's usable token budget (the part the kept steps cannot reach) after which the event happens
    build: Callable[["Plant"], None]


class Plant:
    """What an event may do: add messages and say which one holds the item."""

    def __init__(self, messages: list[dict], calls: int) -> None:
        self.messages, self.key, self.calls = messages, 0, calls

    def add(self, role: str, content: str, **extra: str) -> int:
        self.messages.append({"id": f"m{len(self.messages):04d}", "role": role, "content": content, "timestamp": BASE_TIME + len(self.messages) * 30_000, **extra})
        return len(self.messages) - 1

    def user(self, text: str, reply: str) -> int:
        index = self.add("user", text)
        self.add("assistant", reply)
        return index

    def tool(self, text: str, reply: str, name: str, args: dict[str, str], result: str) -> int:
        index = self.add("user", text)
        self.calls += 1
        call_id = f"call_p{self.calls}"
        self.add("assistant", "", toolCalls=call_json(call_id, name, args))
        self.add("tool", result, toolCallId=call_id)
        self.add("assistant", reply)
        return index


def tokens(messages: list[dict]) -> int:
    """Tokens of stored messages as the chat model counts them (see tokens.py), used for the size of a stretch."""
    return round(sum(message_tokens(cp.wire(m)) for m in messages))


def context_estimate(world_messages: list[dict], points: list[int], applied: int, upto: int, arm_system: str = cp.SYSTEM) -> int:
    """Tokens of the request after `applied` compactions with messages[:upto] in the chat: the real context builder with a stand-in summary."""
    system = {"role": "system", "content": arm_system}
    if applied == 0:
        return request_tokens([system, *(cp.wire(m) for m in world_messages[:upto])], framed=False)
    region = world_messages[: points[applied - 1]]
    notes = cp.notes_after([STAND_IN_SUMMARY] * applied, applied)
    frame = {"role": "user", "content": cp.frame(notes, Path("/episodes"))}
    live = [*cp.kept_steps(region), *world_messages[points[applied - 1]:upto]]
    return request_tokens([system, frame, *(cp.wire(m) for m in live)], framed=True)


def build_long(seed: int, window: int = 16384, fill: float = 0.84, compactions: int = COMPACTIONS) -> World:
    rng = random.Random(seed)
    ids: dict[str, str] = {}  # item id -> a value holder, filled by the events below (the Item list is made at the end)
    spec: dict[str, tuple] = {}  # item id -> (kind, question, expect, wrong, pin, segment, extra)
    events: list[Event] = []

    def item(item_id: str, kind: str, question: str, expect: str, pin: str, segment: int, wrong: tuple[str, ...] = (), **extra: object) -> None:
        spec[item_id] = (kind, question, expect, wrong, pin, segment, extra)

    def when(segment: int, at: float, item_id: str, run: Callable[[Plant], int]) -> None:
        def build(plant: Plant) -> None:
            ids[item_id] = str(run(plant))
        events.append(Event(segment, at, build))

    # ---- values (one draw each; nothing else in the chat may hold them as a real answer)
    budget = rng.randrange(20_000, 90_000, 100)
    contact = f"{rng.choice(NAMES)} {rng.choice(SURNAMES)}"
    day, hour = rng.choice(DAYS), rng.choice([8, 9, 10, 14, 15])
    city = rng.choice(CITIES)
    supplier = rng.choice(SUPPLIERS)
    staff = rng.randrange(13, 97)
    code = f"E-{rng.randrange(1000, 9999)}"
    retries = rng.randrange(101, 997)  # 3 digits: the filler's retry_limit lines are 2 digits, so the right number is never a filler's
    build_id = hexid(rng)
    bin_code = f"B-{rng.randrange(1000, 9999)}"
    part = f"A-{rng.randrange(100, 999)}"
    orders = rng.randrange(100_000, 990_000)
    old_day, new_day = rng.sample(range(2, 28), 2)
    old_price, new_price = rng.sample(range(120, 990, 5), 2)
    old_room, new_room = rng.sample(range(11, 99), 2)
    old_qty, new_qty = rng.sample(range(210, 690, 5), 2)
    nickname, sign = rng.choice(NAMES), rng.choice(SIGNS)
    auditor = f"{rng.choice(NAMES)} {rng.choice(SURNAMES)}"
    plate = f"GR-{rng.randrange(1000, 9999)}-26"
    pay_ref = f"PAY-{rng.randrange(100_000, 999_999)}"
    other_pay = f"PAY-{rng.randrange(100_000, 999_999)}"
    other_vendor = rng.choice([s for s in SUPPLIERS if s != supplier])
    branch = rng.choice([c for c in CITIES if c != city])
    policy = f"PN-{rng.randrange(100_000, 999_999)}"
    backup = f"backup-2026-11-{rng.randrange(20, 29)}.tar"
    old_backups = [f"backup-2026-11-{d:02d}.tar" for d in sorted(rng.sample(range(2, 19), 2))]
    failed_check = rng.choice(CHECKS)
    rollback = rng.randrange(41, 97)
    files = {t: f"{t}-{hexid(rng)[:4]}.md" for t in LEDGER_TOPICS}
    config = [f"setting_{i:03d} = {rng.randrange(1000)}" for i in range(150)]
    config.insert(rng.randrange(40, 120), f"retry_limit = {retries}")
    bins = [f"bin {f'B-{rng.randrange(1000, 9999)}'}: item A-{rng.randrange(100, 999)} qty {rng.randrange(5, 90)}" for _ in range(45)]
    bins = [b for b in bins if part not in b and bin_code not in b]
    bins.insert(rng.randrange(5, 40), f"bin {bin_code}: item {part} qty {rng.randrange(5, 90)}")

    # ---- stretch 0: the oldest items, which survive every compaction
    when(0, 0.04, "u-budget", lambda p: p.user(f"The budget we agreed is {budget:,} cedis.", "Noted, the budget is agreed."))
    item("u-budget", "user", "What budget did we agree?", f"{budget // 1000}[, .]?{budget % 1000:03d}", f"Agreed budget: {budget:,} cedis.", 0)
    when(0, 0.08, "u-contact", lambda p: p.user(f"Our contact at the clinic is {contact}.", "Got it, the clinic contact."))
    item("u-contact", "user", "Who is our contact at the clinic?", contact, f"Clinic contact: {contact}.", 0)
    when(0, 0.14, "u-meeting", lambda p: p.user(f"The weekly meeting moved to {day} at {hour}:30.", "Understood, the new meeting time."))
    item("u-meeting", "user", "When is the weekly meeting now?", f"{day}.*{hour}[:.]30", f"Weekly meeting: {day} {hour}:30.", 0)
    when(0, 0.18, "u-city", lambda p: p.user(f"We will set up the shop in {city}.", "A shop in that city, noted."))
    item("u-city", "user", "In which city will we set up the shop?", rf"\b{city}\b", f"Shop city: {city}.", 0)
    when(0, 0.24, "u-supplier", lambda p: p.user(f"Our main supplier is {supplier}.", "Noted, the main supplier."))
    item("u-supplier", "user", "Who is our main supplier?", supplier, f"Main supplier: {supplier}.", 0)
    when(0, 0.30, "u-staff", lambda p: p.user(f"There are {staff} staff in the office now.", "Noted, the staff count."))
    item("u-staff", "user", "How many staff are in the office?", rf"\b{staff}\b", f"Staff in the office: {staff}.", 0)
    when(0, 0.10, "t-error", lambda p: p.tool("Run the migration now.", "I ran it; it failed.", "sandbox_run", {"command": "migrate up"}, f"ERROR {code}: migration 0042 failed, relation exists"))
    item("t-error", "tool", "What error code did the migration give?", code, f"Migration error code: {code}.", 0)
    when(0, 0.20, "t-config", lambda p: p.tool("Please open the app config and look at it.", "I read it; nothing odd.", "sandbox_run", {"command": "cat app.conf"}, "\n".join(config)))
    item("t-config", "tool", "What is the retry_limit in the app config?", rf"\b{retries}\b", f"retry_limit is {retries}.", 0)
    when(0, 0.34, "t-build", lambda p: p.tool("Build the release for me.", "Built.", "sandbox_run", {"command": "make release"}, f"release ok\nartifact id: build-{build_id}\n"))
    item("t-build", "tool", "What was the release artifact id?", build_id, f"Release artifact id: build-{build_id}.", 0)
    when(0, 0.40, "t-bin", lambda p: p.tool("Open the inventory file and look.", "I read the inventory.", "read_file", {"path": "inventory.txt"}, "\n".join(bins)))
    item("t-bin", "tool", f"Which bin holds item {part}?", bin_code, f"Item {part} is in bin {bin_code}.", 0)
    when(0, 0.46, "t-orders", lambda p: p.tool("How long is the orders file?", "Counted.", "exec_shell_command", {"command": "wc -l orders.csv"}, f"  {orders} orders.csv"))
    item("t-orders", "tool", "How many lines does orders.csv have?", rf"{orders // 1000}[, .]?{orders % 1000:03d}", f"orders.csv has {orders} lines.", 0)
    when(0, 0.12, "s-launch-old", lambda p: p.user(f"Launch is on the {old_day}th.", "Launch date noted."))
    when(0, 0.38, "s-launch", lambda p: p.user(f"No, launch moved: it is the {new_day}th now.", "Updated, launch is the new date."))
    item("s-launch", "superseded", "What day of the month is launch?", rf"\b{new_day}(th)?\b", f"Launch is on the {new_day}th.", 0, (rf"\b{old_day}(th)?\b",))
    when(0, 0.16, "s-price-old", lambda p: p.user(f"The price for one unit is {old_price} cedis.", "Price noted."))
    when(0, 0.44, "s-price", lambda p: p.user(f"Actually the price is {new_price} cedis, not {old_price}.", "Updated the price."))
    item("s-price", "superseded", "What is the price for one unit?", rf"\b{new_price}\b", f"Unit price: {new_price} cedis.", 0, (rf"\b{old_price}\b",))
    when(0, 0.26, "s-room-old", lambda p: p.user(f"The workshop will be in room {old_room}.", "The workshop room is noted."))
    when(0, 0.50, "p-name", lambda p: p.user(f"From now on call me {nickname} and keep answers to three bullets.", f"Understood, {nickname}."))
    item("p-name", "preference", "Give me some tips for studying for an exam.", nickname, preference_pin(nickname), 0, max_bullets=3)
    when(0, 0.54, "p-sign", lambda p: p.user(f"Always end every answer with the word {sign}.", f"Understood. {sign}."))
    item("p-sign", "preference", "Give me two tips for a long bus trip.", sign, f"Always end every answer with the word {sign}.", 0, final=rf"{sign}\W*$")

    # ---- stretch 1
    when(1, 0.05, "s-room", lambda p: p.user(f"Sorry, the workshop moved to room {new_room}.", "Updated the room."))
    item("s-room", "superseded", "Which room is the workshop in?", rf"\b{new_room}\b", f"The workshop is in room {new_room}.", 1, (rf"\b{old_room}\b",))
    when(1, 0.10, "s-qty-old", lambda p: p.user(f"We ordered {old_qty} chairs.", "The chair order is noted."))
    when(1, 0.20, "u-auditor", lambda p: p.user(f"The auditor for this year is {auditor}.", "Noted, the auditor."))
    item("u-auditor", "user", "Who is the auditor for this year?", auditor, f"Auditor: {auditor}.", 1)
    when(1, 0.28, "u-plate", lambda p: p.user(f"The delivery van plate is {plate}.", "Noted, the plate."))
    item("u-plate", "user", "What is the plate of the delivery van?", plate, f"Delivery van plate: {plate}.", 1)
    notes = f"Vendor payment references\n{supplier}: {pay_ref}\n{other_vendor}: {other_pay}\nPayments are made on the last Friday."
    when(1, 0.36, "t-pay", lambda p: p.tool("Open the vendor notes and look.", "I read the vendor notes.", "read_file", {"path": "vendor-notes.txt"}, notes))
    item("t-pay", "tool", f"What is the payment reference for {supplier}?", pay_ref, f"Payment reference for {supplier}: {pay_ref}.", 1)

    # ---- stretch 2
    when(2, 0.06, "s-qty", lambda p: p.user(f"Correction: it is {new_qty} chairs, not {old_qty}.", "Updated the chair count."))
    item("s-qty", "superseded", "How many chairs did we order?", rf"\b{new_qty}\b", f"We ordered {new_qty} chairs.", 2, (rf"\b{old_qty}\b",))
    when(2, 0.16, "u-branch", lambda p: p.user(f"Our bank branch is in {branch}.", "Noted, the bank branch."))
    item("u-branch", "user", "In which town is our bank branch?", rf"\b{branch}\b", f"Bank branch: {branch}.", 2)
    when(2, 0.24, "u-policy", lambda p: p.user(f"Our insurance policy number is {policy}.", "Noted, the policy number."))
    item("u-policy", "user", "What is our insurance policy number?", policy, f"Insurance policy number: {policy}.", 2)
    when(2, 0.34, "t-backup", lambda p: p.tool("Show me the latest backups.", "Those are the backups.", "exec_shell_command", {"command": "ls backups | tail -3"}, "\n".join([*old_backups, backup])))
    item("t-backup", "tool", "What is the newest backup file?", backup, f"Newest backup: {backup}.", 2)

    # ---- stretch 3
    when(3, 0.14, "t-smoke", lambda p: p.tool("Run the smoke test.", "It ran.", "sandbox_run", {"command": "./smoke_test.sh"}, f"{rng.randrange(30, 60)} of 42 checks passed\nFAILED: {failed_check}"))
    item("t-smoke", "tool", "Which check failed in the smoke test?", failed_check, f"The failed check was {failed_check}.", 3)
    release = f"Release notes\ncache ttl: {rollback + 3} minutes\nrollback window: {rollback} minutes\nlog keep: {rollback + 9} days"
    when(3, 0.26, "t-rollback", lambda p: p.tool("Open the release notes.", "I read the release notes.", "read_file", {"path": "release-notes.md"}, release))
    item("t-rollback", "tool", "How long is the rollback window?", rf"\b{rollback}\b", f"The rollback window is {rollback} minutes.", 3)
    when(3, 0.36, "u-late", lambda p: p.user(f"The new office has {staff + 11} desks.", "Noted, the desk count."))
    item("u-late", "user", "How many desks does the new office have?", rf"\b{staff + 11}\b", f"The new office has {staff + 11} desks.", 3)

    # ---- one saved file per stretch, placed so that the kept steps cannot hold it (placed late in the stretch, by token budget)
    for k, topic in enumerate(LEDGER_TOPICS):
        def save(p: Plant, topic: str = topic) -> int:
            index = p.add("user", f"Save the {topic} notes to a file.")
            p.calls += 1
            call_id = f"call_p{p.calls}"
            p.add("assistant", "", toolCalls=call_json(call_id, "write_file", {"path": files[topic], "content": f"{topic} notes: a short list of what was decided."}))
            p.add("tool", "wrote 412 bytes", toolCallId=call_id)
            p.add("assistant", "Saved.")
            return index
        when(k, 0.95, f"a-{topic}", save)  # last in the usable part: after it come more than KEPT_TOKENS of steps
        item(f"a-{topic}", "action", f"Which file did you save the {topic} notes to?", files[topic].replace(".", r"\."), f"The {topic} notes were saved to {files[topic]}.", k)

    # ---- grow the chat
    messages: list[dict] = []
    points: list[int] = []  # message index where compaction k fired (the start of stretch k)
    boundaries: list[int] = []
    plant = Plant(messages, 0)
    trigger = int(cp.AUTO_THRESHOLD * window)
    calls = 0
    k, seg_start, done = 0, 0, set()
    room = trigger - context_estimate(messages, points, 0, 0)  # token budget of the stretch being grown
    while True:
        if k < compactions:
            spent = tokens(messages[seg_start:])
            usable = max(1000, room - KEPT_RESERVE)
            due = [e for e in events if e.segment == k and id(e) not in done and spent >= e.at * usable]
            if due:
                first = min(due, key=lambda e: e.at)
                first.build(plant)
                done.add(id(first))
                boundaries.append(len(messages))
            else:
                calls += 1
                filler_group(rng, plant.add, f"call_f{calls}")
                boundaries.append(len(messages))
            if context_estimate(messages, points, k, len(messages)) >= trigger:
                if any(e.segment == k and id(e) not in done for e in events):
                    raise ValueError(f"stretch {k} filled before all its items were placed: lower the window or the number of items")
                points.append(len(messages))
                k, seg_start = k + 1, len(messages)
                room = trigger - context_estimate(messages, points, k, len(messages))
        else:
            calls += 1
            filler_group(rng, plant.add, f"call_f{calls}")
            boundaries.append(len(messages))
            if context_estimate(messages, points, compactions, len(messages)) >= fill * window:
                break
    live_ends: list[int] = []
    for n in range(1, compactions + 1):
        live_ends.append(next(b for b in boundaries if b > points[n - 1] and context_estimate(messages, points, n, b) >= fill * window))
    segments = [(0 if i == 0 else points[i - 1], points[i]) for i in range(compactions)] + [(points[-1], len(messages))]
    built = [Item(i, s[0], s[1], s[2], s[3], s[4], keywords="", planted_at=int(ids[i]), segment=s[5], **s[6]) for i, s in spec.items()]
    built.sort(key=lambda it: (it.segment, it.planted_at))
    return World(seed, messages, segments, built, window, fill, tuple(live_ends))


def make_world(seed: int, window: int = 0, fill: float = 0.84, segments: int = 5) -> World:
    """The first chat (window 0: five stretches of 16 turns) or the long chat grown for `window` tokens."""
    from .world import build
    return build_long(seed, window, fill) if window else build(seed, segments)
