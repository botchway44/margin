"""Pins follow-ups (C-202; docs/plans/pins.md "decided 2026-12-10 (defaults, owner can change)"): undo tombstones that survive a restart and are lifted by a hand pin or
a correction, sensitive personal facts that are never auto-pinned, an automatic-pin budget saved per reply, turns with no message ids, and one lock per chat.
Everything here uses temporary folders and a fake observer: no model, no ~/.margin, no running server."""

import json
import threading
import time
import uuid
from pathlib import Path

import pytest

import chatstore.pins as pins_module
from chatstore.autopin_deny import denied, personal_fact
from chatstore import pin_marks
from chatstore.autopins import AutoPins, _msg_key
from chatstore.chat_locks import ChatLocks
from chatstore.chatdirs import ChatDirs
from chatstore.pin_observer import PinObserver, Proposal
from chatstore.pins import PinStore
from chatstore.prefs import Prefs

CONV = "9ad6d2a6-aaaa-bbbb-cccc-0123456789ab"
OTHER = "1b2c3d4e-aaaa-bbbb-cccc-0123456789ab"
BUDGET = "My budget is 48,500 cedis."


def user(text: str, mid: str | None = "u1", ts: int = 1) -> dict:
    return {"id": mid, "role": "user", "content": text, "timestamp": ts} if mid else {"role": "user", "content": text, "timestamp": ts}


def reply(text: str = "Ok.", mid: str | None = "a1") -> dict:
    return {"id": mid, "role": "assistant", "content": text, "timestamp": 2} if mid else {"role": "assistant", "content": text, "timestamp": 2}


def made(out: dict) -> list[str]:
    return [m["pin"]["text"] for m in out["made"]]


class Rig:
    def __init__(self, tmp_path: Path) -> None:
        self.dirs = ChatDirs.at(tmp_path / "margin-data")
        self.prefs = Prefs(tmp_path / "prefs.json")
        self.start()

    def start(self) -> None:
        """A fresh store and fresh in-memory tables on the same folder: what a restart leaves."""
        self.pins = PinStore(self.dirs, lambda conv: None)
        self.auto = AutoPins(self.pins, self.prefs)


@pytest.fixture
def rig(tmp_path: Path) -> Rig:
    return Rig(tmp_path)


# ---------------------------------------------------------------- (1) undo tombstones

def test_undo_blocks_that_topic_in_this_chat_across_a_restart_and_a_tidied_history(rig: Rig, monkeypatch: pytest.MonkeyPatch):
    first = rig.auto.observe(CONV, [user(BUDGET), reply()])
    assert made(first) == [BUDGET]
    monkeypatch.setattr(pins_module, "PIN_HISTORY_KEEP", 0)  # the removed pin is tidied out of the history at once: only the tombstone remembers it
    rig.pins.remove(CONV, first["made"][0]["pin"]["id"])
    assert not [p for p in rig.pins.read(CONV)["pins"] if p["status"] == "removed"]
    rig.start()
    assert rig.auto.observe(CONV, [user(BUDGET, "u2"), reply("Ok.", "a2")])["made"] == []
    assert rig.pins.blocked_keys(CONV) == {"budget"}


def test_an_undo_in_one_chat_does_not_block_other_chats(rig: Rig):
    first = rig.auto.observe(CONV, [user(BUDGET), reply()])
    rig.pins.remove(CONV, first["made"][0]["pin"]["id"])
    assert made(rig.auto.observe(OTHER, [user(BUDGET), reply()])) == [BUDGET]


def test_a_correction_for_the_undone_topic_is_pinned_and_lifts_the_block(rig: Rig):
    first = rig.auto.observe(CONV, [user(BUDGET), reply()])
    rig.pins.remove(CONV, first["made"][0]["pin"]["id"])
    out = rig.auto.observe(CONV, [user("Actually, my budget is now 52,000 cedis.", "u2"), reply("Ok.", "a2")])
    assert made(out) == ["Actually, my budget is now 52,000 cedis."]
    assert rig.pins.blocked_keys(CONV) == set()


def test_a_correction_that_repeats_the_undone_value_does_not_lift_the_block(rig: Rig):
    first = rig.auto.observe(CONV, [user(BUDGET), reply()])
    rig.pins.remove(CONV, first["made"][0]["pin"]["id"])
    for n, lead in enumerate(["Actually, ", "No, ", "Sorry, correction: "]):
        out = rig.auto.observe(CONV, [user(lead + BUDGET[0].lower() + BUDGET[1:], f"u{n + 2}"), reply("Ok.", f"a{n + 2}")])
        assert out["made"] == [], lead
    assert rig.pins.blocked_keys(CONV) == {"budget"}


SAME_VALUE = ["My budget is now 48,500 cedis.", "My budget is 48,500 cedis, actually.", "My budget is actually 48,500 cedis.", "Actually my budget is still 48,500 cedis.",
              "Actually, the budget is 48,500 cedis.", "No, my budget is 48,500 cedis.", "My budget is just 48,500 cedis."]


@pytest.mark.parametrize("line", SAME_VALUE)
def test_saying_the_undone_value_again_in_other_words_does_not_lift_the_block(rig: Rig, line: str):
    first = rig.auto.observe(CONV, [user(BUDGET), reply()])
    rig.pins.remove(CONV, first["made"][0]["pin"]["id"])
    assert rig.auto.observe(CONV, [user(line, "u2"), reply("Ok.", "a2")])["made"] == []
    assert rig.pins.blocked_keys(CONV) == {"budget"}


@pytest.mark.parametrize("line", ["My budget is 50,000 cedis.", "Actually, my budget is 50,000 cedis.", "My budget is now 52,000 cedis, actually."])
def test_a_genuinely_new_value_is_pinned_and_lifts_the_block(rig: Rig, line: str):
    first = rig.auto.observe(CONV, [user(BUDGET), reply()])
    rig.pins.remove(CONV, first["made"][0]["pin"]["id"])
    assert made(rig.auto.observe(CONV, [user(line, "u2"), reply("Ok.", "a2")])) == [line]
    assert rig.pins.blocked_keys(CONV) == set()


def test_a_correction_with_no_room_does_not_lift_the_block(rig: Rig):
    first = rig.auto.observe(CONV, [user(BUDGET), reply()])
    rig.pins.remove(CONV, first["made"][0]["pin"]["id"])
    for n in range(30):
        rig.pins.add(CONV, {"text": f"A pin the person made by hand number {n}", "kind": "hand"})
    out = rig.auto.observe(CONV, [user("Actually, my budget is now 52,000 cedis.", "u2"), reply("Ok.", "a2")])
    assert out["made"] == [] and rig.pins.blocked_keys(CONV) == {"budget"}


def test_one_bad_tombstone_drops_only_itself(rig: Rig, monkeypatch: pytest.MonkeyPatch):
    monkeypatch.setattr(pins_module, "PIN_HISTORY_KEEP", 0)  # only the tombstone remembers the undo
    first = rig.auto.observe(CONV, [user(BUDGET), reply()])
    rig.pins.remove(CONV, first["made"][0]["pin"]["id"])
    path = rig.dirs.pins_file(CONV)
    lines = path.read_text().split("\n")
    meta = json.loads(lines[0])
    meta["blocked"].append({"key": 7, "w": "nope", "q": None})
    path.write_text("\n".join([json.dumps(meta), *lines[1:]]))
    rig.start()
    assert rig.pins.blocked_keys(CONV) == {"budget"} and rig.pins.read(CONV)["pins"] == []


def test_pinning_the_topic_by_hand_lifts_the_block(rig: Rig):
    first = rig.auto.observe(CONV, [user(BUDGET), reply()])
    rig.pins.remove(CONV, first["made"][0]["pin"]["id"])
    hand = rig.pins.add(CONV, {"text": "The budget stands at 60,000 cedis.", "kind": "hand", "key": "budget"})
    rig.pins.remove(CONV, hand["pin"]["id"])
    assert rig.pins.blocked_keys(CONV) == set()
    assert made(rig.auto.observe(CONV, [user(BUDGET, "u2"), reply("Ok.", "a2")])) == [BUDGET]


def test_putting_the_pin_back_lifts_its_tombstone(rig: Rig):
    first = rig.auto.observe(CONV, [user(BUDGET), reply()])
    pid = first["made"][0]["pin"]["id"]
    rig.pins.remove(CONV, pid)
    rig.pins.undo(CONV, pid)
    assert rig.pins.blocked_keys(CONV) == set()


def test_a_file_from_before_tombstones_seeds_them_from_its_removed_pins(rig: Rig):
    rig.pins.add(CONV, {"text": "I prefer short answers.", "kind": "auto", "origin": "auto-rule", "from": "you", "key": "prefer"})
    state_path = rig.dirs.pins_file(CONV)
    pin_id = rig.pins.read(CONV)["pins"][0]["id"]
    rig.pins.remove(CONV, pin_id)
    lines = [ln for ln in state_path.read_text().split("\n") if ln.strip()]
    meta = json.loads(lines[0])
    meta.pop("blocked")
    state_path.write_text("\n".join([json.dumps(meta), *lines[1:]]) + "\n")
    rig.start()
    assert rig.pins.suppressed(CONV, "I prefer short answers.", None)


# ---------------------------------------------------------------- (2) sensitive personal facts

DENIED = ["My date of birth is 4 May 1990.", "My birthday is on the 4th of May.", "My passport number is on the blue form.", "My ghana card number is with my lawyer.",
          "My bank account number is at the Accra branch.", "My password is a long phrase about rivers.", "I have diabetes and I take insulin, remember that."]


@pytest.mark.parametrize("line", DENIED)
def test_a_sensitive_personal_fact_is_never_auto_pinned_by_the_rules(rig: Rig, line: str):
    assert denied(line)
    assert rig.auto.observe(CONV, [user(line), reply()])["made"] == []


def test_the_person_can_still_pin_such_a_line_by_hand(rig: Rig):
    assert rig.pins.add(CONV, {"text": DENIED[0], "kind": "hand"})["outcome"] == "added"


def test_ordinary_facts_are_not_denied():
    assert not any(denied(t) for t in [BUDGET, "I prefer short answers with examples.", "My launch date is 5 March 2027."])
    assert personal_fact("My date of birth is 4 May 1990.") and not personal_fact("The lease ends in April.")


class FakeObserver(PinObserver):
    """Stands in for the model observer: returns the one proposal it was given, for whatever it is asked."""

    def __init__(self, text: str) -> None:  # no writer, no model: propose() is replaced
        self.text = text

    def propose(self, sentences, still_ok, outside_trim=lambda s: s):
        return Proposal({"text": self.text, "quote": self.text, "key": None}, "auto-model", "local", False, sentences), None


def test_the_model_observer_cannot_pin_a_sensitive_personal_fact_either(rig: Rig):
    line = "My date of birth is 4 May 1990 and I live in Accra for work."
    rig.auto = AutoPins(rig.pins, rig.prefs, observer=FakeObserver(line))
    assert rig.auto.observe(CONV, [user(line + " Please keep the plan for the new office simple and short."), reply()])["made"] == []


# ---------------------------------------------------------------- (3) the budget is saved per reply

def test_the_per_reply_budget_survives_a_restart_an_undo_and_a_tidied_history(rig: Rig, monkeypatch: pytest.MonkeyPatch):
    monkeypatch.setattr(pins_module, "PIN_HISTORY_KEEP", 0)
    ids = []
    for n in range(2):
        out = rig.pins.add(CONV, {"text": f"Automatic pin number {n}", "kind": "auto", "origin": "auto-rule", "from": "you", "ref": {"msg": "u1"}, "key": f"k{n}"}, reply="u1")
        ids.append(out["pin"]["id"])
    for pid in ids:
        rig.pins.remove(CONV, pid)
    rig.start()
    assert rig.pins.spent_for(CONV, "u1") == 2
    out = rig.auto.observe(CONV, [user("I prefer short answers with examples. Always send the report to finance first."), reply()])
    assert out["made"] == []


def test_the_saved_count_does_not_touch_another_reply(rig: Rig):
    rig.pins.add(CONV, {"text": "Automatic pin zero", "kind": "auto", "origin": "auto-rule", "from": "you"}, reply="u1")
    rig.start()
    assert made(rig.auto.observe(CONV, [user("I prefer short answers with examples.", "u2"), reply()])) == ["I prefer short answers with examples."]


# ---------------------------------------------------------------- (4) turns with no message ids

# The app always sends a real timestamp (ui pin-auto.ts), so the time tells two id-less turns apart; a message with no timestamp at all is the only case that cannot be.
# The app sends ONLY the latest turn (the person's message and what follows it), so the person's message is always first in the list.

def test_two_turns_without_ids_are_both_observed(rig: Rig):
    assert made(rig.auto.observe(CONV, [user("I prefer short answers with examples.", None, 1), reply("Ok.", None)])) == ["I prefer short answers with examples."]
    assert made(rig.auto.observe(CONV, [user("My budget is 48,500 cedis.", None, 2), reply("Noted.", None)])) == [BUDGET]


def test_two_id_less_turns_with_the_same_words_and_reply_are_told_apart_by_their_time(rig: Rig):
    one, two = [user("I prefer short answers with examples.", None, 1), reply("Ok.", None)], [user("I prefer short answers with examples.", None, 999), reply("Ok.", None)]
    assert _msg_key(one[0]) != _msg_key(two[0])
    rig.auto.observe(CONV, one)
    assert rig.auto.observe(CONV, two)["skipped"] != "seen"


def test_the_same_turn_without_ids_is_still_read_once(rig: Rig):
    turn = [user("I prefer short answers with examples.", None), reply("Ok.", None)]
    assert len(made(rig.auto.observe(CONV, turn))) == 1
    assert rig.auto.observe(CONV, turn)["skipped"] == "seen"
    rig.start()
    assert rig.auto.observe(CONV, turn)["made"] == []  # a restart reads it again, and the saved duplicate check keeps it one pin


def test_two_id_less_turns_do_not_share_one_budget(rig: Rig):
    text = "I prefer short answers with examples. Always send the report to finance first."
    assert len(made(rig.auto.observe(CONV, [user(text, None, 1), reply("Ok.", None)]))) == 2
    rig.pins.add(CONV, {"text": "Another automatic pin", "kind": "auto", "origin": "auto-rule", "from": "you"}, reply=_msg_key(user(text, None, 1)))
    later = [user("I prefer long answers without examples. Never use the metric system.", None, 2), reply("Ok.", None)]
    assert len(made(rig.auto.observe(CONV, later))) == 2  # a new turn has its own budget


# ---------------------------------------------------------------- (5) one lock per chat

class Gated(PinStore):
    """A store whose reads of one chat wait until told, and whose adds count how many run at once."""

    def __init__(self, *args, hold: str | None = None, **kwargs) -> None:
        super().__init__(*args, **kwargs)
        self.hold = hold
        self.inside, self.release = threading.Event(), threading.Event()
        self.running = self.peak = 0
        self._count = threading.Lock()

    def read(self, conv):
        if conv == self.hold and not self.release.is_set():
            self.inside.set()
            self.release.wait(10)
        return super().read(conv)

    def add(self, conv, raw, **kwargs):
        with self._count:
            self.running += 1
            self.peak = max(self.peak, self.running)
        time.sleep(0.05)
        try:
            return super().add(conv, raw, **kwargs)
        finally:
            with self._count:
                self.running -= 1


def test_two_chats_are_observed_at_the_same_time(tmp_path: Path):
    store = Gated(ChatDirs.at(tmp_path / "d"), lambda conv: None, hold=CONV)
    auto = AutoPins(store, Prefs(tmp_path / "p.json"))
    slow = threading.Thread(target=lambda: auto.observe(CONV, [user("I prefer short answers with examples."), reply()]))
    slow.start()
    assert store.inside.wait(5)  # chat one is inside its read, holding its lock
    result: list[dict] = []
    fast = threading.Thread(target=lambda: result.append(auto.observe(OTHER, [user("I prefer short answers with examples."), reply()])))
    fast.start()
    fast.join(5)
    done = not fast.is_alive()
    store.release.set()
    slow.join(10)
    fast.join(10)
    assert done and made(result[0]) == ["I prefer short answers with examples."]


def test_one_chat_is_still_observed_one_reply_at_a_time(tmp_path: Path):
    store = Gated(ChatDirs.at(tmp_path / "d"), lambda conv: None)
    auto = AutoPins(store, Prefs(tmp_path / "p.json"))
    turns = [[user(f"I prefer answer style number {n} with examples.", f"u{n}"), reply("Ok.", f"a{n}")] for n in range(4)]
    threads = [threading.Thread(target=auto.observe, args=(CONV, t)) for t in turns]
    [t.start() for t in threads]
    [t.join(20) for t in threads]
    assert store.peak == 1


def test_the_lock_table_is_bounded_and_never_drops_a_lock_in_use():
    locks = ChatLocks(limit=4)
    with locks.hold("busy"):
        for n in range(30):
            with locks.hold(str(uuid.uuid4())):
                pass
        assert locks.size() <= 5  # the limit, plus the one in use
        assert "busy" in locks._locks
    for n in range(30):
        with locks.hold(f"c{n}"):
            pass
    assert locks.size() <= 4


# ---- the value of a sentence: reworded numbers, currency, approximations, keyless rules
@pytest.mark.parametrize("line", ["My budget is 48500 cedis.", "My budget is GHS 48,500.", "My budget is about 48,500 cedis.", "My budget is around 48,500 cedis.", "My budget is ~48,500 cedis."])
def test_the_same_number_written_another_way_does_not_lift_the_block(rig: Rig, line: str):
    first = rig.auto.observe(CONV, [user(BUDGET), reply()])
    rig.pins.remove(CONV, first["made"][0]["pin"]["id"])
    assert rig.auto.observe(CONV, [user(line, "u2"), reply("Ok.", "a2")])["made"] == []


def test_a_reworded_day_and_a_reworded_keyless_rule_stay_blocked(rig: Rig):
    for one, two in [("My deadline is Friday.", "My deadline is on Friday."), ("Please always use tabs.", "Always use tabs please.")]:
        first = rig.auto.observe(CONV, [user(one, "ua"), reply("Ok.", "aa")])
        assert made(first) == [one]
        rig.pins.remove(CONV, first["made"][0]["pin"]["id"])
        assert rig.auto.observe(CONV, [user(two, "ub"), reply("Ok.", "ab")])["made"] == []


def test_no_changes_the_meaning_of_a_value():
    assert pin_marks.value_of("Always use no semicolons.") != pin_marks.value_of("Always use semicolons.")
    assert pin_marks.value_of("No, my budget is 48,500 cedis.") == pin_marks.value_of("My budget is 48,500 cedis.")


def test_a_tombstone_without_a_value_compares_whole_words():
    old = {"key": "budget", "w": pin_marks._digest(BUDGET), "q": None, "v": None}
    assert pin_marks.verdict([old], "Actually, my budget is now 52,000 cedis.", "budget", None, True) == (False, True)
    assert pin_marks.verdict([old], BUDGET, "budget", None, True) == (True, False)
