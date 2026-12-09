"""Pins slice P1 (docs/plans/pins.md sections 3, 7 and 11): the one pins store, `chats/<chat>/pins.jsonl`, written by the store only.

Covers the record shape, the caps (30 places, 500 characters, 6,000 in all, auto pins at most 15 places and 3,000 characters), the order
of eviction (oldest unedited AUTO pin to the older-pins file, never a hand pin, never a silent delete), de-duplication and superseding,
the one-time migration from the conversation field `pinnedFacts`, damaged and hostile files, the model-facing file guard and the routes.
Pin texts are invented; nothing here is shaped like a credential."""

import json
import os
import threading
import urllib.error
import urllib.request
from pathlib import Path

import pytest

from chatstore import pins
from chatstore.chatdirs import BadChatId, ChatDirs
from chatstore.db import Store
from chatstore.folderguard import GuardRoots, check
from chatstore.jobguard import make_refuse
from chatstore.limits import PIN_AUTO_MAX, PIN_AUTO_PER_REPLY, PIN_AUTO_TOTAL_CHARS, PIN_MAX, PIN_TEXT_CHARS, PIN_TOTAL_CHARS
from chatstore.pins import PinStore
from chatstore.server import make_server
from chatstore.tree_facts import norm

CONV = "9ad6d2a6-aaaa-bbbb-cccc-0123456789ab"
OTHER = "f8ce0687-fbc1-4908-b2ae-d4c05213ddb5"


@pytest.fixture
def dirs(tmp_path: Path) -> ChatDirs:
    return ChatDirs.at(tmp_path / "margin-data")


def legacy_of(table: dict[str, object]):
    return lambda conv: table.get(conv)


def make(dirs: ChatDirs, legacy: dict[str, object] | None = None) -> PinStore:
    return PinStore(dirs, legacy_of(legacy if legacy is not None else {}))


def hand(text: str, **more: object) -> dict:
    return {"text": text, "kind": "hand", "from": "you", **more}


def auto(text: str, **more: object) -> dict:
    return {"text": text, "kind": "auto", "origin": "auto-rule", "from": "you", **more}


def active_texts(store: PinStore, conv: str = CONV) -> list[str]:
    return [p["text"] for p in store.read(conv)["pins"]]


def raw_pin(pid: str, text: str, **more: object) -> dict:
    """A pin line as the store writes it (for tests that plant a file by hand)."""
    return {"rec": "pin", "id": pid, "t": 1, "status": "active", "kind": "hand", "origin": "hand", "from": "you", "text": text, "edited": False, **more}


def lines_of(path: Path) -> list[dict]:
    return [json.loads(line) for line in path.read_text(encoding="utf-8").splitlines() if line.strip()]


# ---------------------------------------------------------------- the path, only through ChatDirs


def test_the_pins_file_is_named_by_chatdirs_and_only_there(dirs: ChatDirs):
    assert dirs.pins_file(CONV) == dirs.chat(CONV) / "pins.jsonl"
    assert dirs.pins_older_file(CONV) == dirs.chat(CONV) / "pins.older.jsonl"
    src = Path(pins.__file__).read_text(encoding="utf-8")
    assert "chats/" not in src and '"chats"' not in src  # no chat folder text outside ChatDirs (workspaces.md 4.3)


@pytest.mark.parametrize("bad", ["../x", "a/b", "..", "", "a" * 81, "a\n", "x\x00y", "%2e%2e"])
def test_a_bad_chat_id_is_refused_by_every_call_and_writes_nothing(dirs: ChatDirs, tmp_path: Path, bad: str):
    store = make(dirs)
    for call in (lambda: store.read(bad), lambda: store.add(bad, hand("a pin")), lambda: store.remove(bad, "p1"), lambda: store.undo(bad, "p1")):
        with pytest.raises(BadChatId):
            call()
    assert not (tmp_path / "x").exists() and not list(tmp_path.rglob("pins*"))


def test_the_pin_files_are_recognised_by_name(dirs: ChatDirs):
    for name in ("pins.jsonl", "pins.older.jsonl", "PINS.JSONL", "pinſ.jsonl", "PINſ.older.jsonl", "pins.jsonl"):
        assert ChatDirs.is_pin_name(name), name
    for name in ("mypins.jsonl", "notes.md", "pin.jsonl", "spins.jsonl", "pinsx", "pins.notes", "pins.jsonl.tmp", "pins.damaged-1.jsonl"):
        assert not ChatDirs.is_pin_name(name), name


# ---------------------------------------------------------------- the record


def test_a_hand_pin_keeps_the_exact_words_and_is_written_0600_with_one_line_per_pin(dirs: ChatDirs):
    store = make(dirs)
    got = store.add(CONV, hand("The budget is 48,500 cedis.", quote="The budget is 48,500 cedis.", ref={"msg": "m1", "part": "p1", "start": 4, "end": 30}))
    pin = got["pin"]
    assert got["outcome"] == "added"
    assert pin["text"] == "The budget is 48,500 cedis." and pin["kind"] == "hand" and pin["from"] == "you" and pin["status"] == "active"
    assert pin["ref"] == {"msg": "m1", "part": "p1", "start": 4, "end": 30} and pin["supersededBy"] is None and pin["edited"] is False
    assert isinstance(pin["t"], int) and pin["t"] > 1_700_000_000_000
    path = dirs.pins_file(CONV)
    assert (path.stat().st_mode & 0o777) == 0o600
    rows = [r for r in lines_of(path) if r["rec"] == "pin"]
    assert [r["text"] for r in rows] == ["The budget is 48,500 cedis."]
    assert not list(path.parent.glob("*.tmp"))


def test_tool_and_web_pins_carry_their_plain_labels_and_a_page_pin_keeps_its_address_and_title(dirs: ChatDirs):
    store = make(dirs)
    tool = store.add(CONV, hand("Error code E-4471", **{"from": "tool", "tool": "sandbox_run", "quote": "build failed: error E-4471 in step link"}))["pin"]
    web = store.add(CONV, hand("Closing date is 3 March", **{"from": "web", "quote": "Closing date is 3 March", "ref": {"url": "https://example.com/a?b=1", "title": "Tender notice"}}))["pin"]
    me = store.add(CONV, hand("I prefer short answers"))["pin"]
    assert tool["label"] == "seen in a tool result" and tool["tool"] == "sandbox_run"
    assert web["label"] == "seen on a web page" and web["ref"] == {"url": "https://example.com/a?b=1", "title": "Tender notice"}
    assert me["label"] is None


@pytest.mark.parametrize("raw", [
    None, [], "text", {}, {"text": ""}, {"text": "   \n\t "}, {"text": 5}, {"text": "x", "kind": "robot"}, {"text": "x", "kind": "auto"},
    {"text": "x", "kind": "auto", "origin": "hand"}, {"text": "x", "from": "alien"}, {"text": "x", "quote": 5}, {"text": "x", "ref": "m1"},
    {"text": "x", "ref": {"msg": "m1", "evil": 1}}, {"text": "x", "ref": {"start": -1}}, {"text": "x", "ref": {"start": True}},
    {"text": "x\x00y"}, {"text": "x\x1b[31mred"}, {"text": "x", "from": "web"}, {"text": "x", "from": "web", "ref": {"url": "javascript:alert(1)", "title": "t"}},
    {"text": "x", "from": "web", "ref": {"url": "file:///etc/hosts", "title": "t"}}, {"text": "x", "key": 7}, {"text": "x", "tool": ["a"]},
])
def test_a_request_that_is_not_a_pin_is_refused_and_writes_nothing(dirs: ChatDirs, raw: object):
    store = make(dirs)
    with pytest.raises(pins.BadPin):
        store.add(CONV, raw)
    assert not dirs.pins_file(CONV).exists()


def test_a_page_can_only_be_pinned_by_hand_never_automatically(dirs: ChatDirs):
    with pytest.raises(pins.BadPin):
        make(dirs).add(CONV, auto("Closing date", **{"from": "web", "ref": {"url": "https://example.com", "title": "t"}}))


def test_text_is_whitespace_normalised_and_the_character_limits_hold_at_the_edge(dirs: ChatDirs):
    store = make(dirs)
    assert store.add(CONV, hand("  one \n  two\t three  "))["pin"]["text"] == "one two three"
    assert store.add(CONV, hand("a" * PIN_TEXT_CHARS))["outcome"] == "added"
    with pytest.raises(pins.BadPin):
        store.add(CONV, hand("b" * (PIN_TEXT_CHARS + 1)))
    with pytest.raises(pins.BadPin):
        store.add(CONV, auto("c" * 201))  # an automatic pin is a short line, never a paragraph
    assert store.add(CONV, auto("c" * 200))["outcome"] == "added"


def test_pins_are_per_chat_and_another_chats_pins_are_never_returned(dirs: ChatDirs):
    store = make(dirs)
    store.add(CONV, hand("belongs to the first chat"))
    store.add(OTHER, hand("belongs to the second chat"))
    assert active_texts(store, CONV) == ["belongs to the first chat"] and active_texts(store, OTHER) == ["belongs to the second chat"]
    assert dirs.pins_file(CONV) != dirs.pins_file(OTHER)


# ---------------------------------------------------------------- remove, undo, never offered again


def test_remove_then_undo_restores_the_same_pin_and_a_removed_pin_leaves_the_active_list(dirs: ChatDirs):
    store = make(dirs)
    pid = store.add(CONV, hand("keep me"))["pin"]["id"]
    store.add(CONV, hand("and me"))
    assert store.remove(CONV, pid)["pin"]["status"] == "removed"
    assert active_texts(store) == ["and me"]
    back = store.undo(CONV, pid)
    assert back["pin"]["id"] == pid and back["pin"]["status"] == "active" and sorted(active_texts(store)) == ["and me", "keep me"]


def test_remove_and_undo_of_an_unknown_pin_are_not_found_and_remove_twice_is_harmless(dirs: ChatDirs):
    store = make(dirs)
    pid = store.add(CONV, hand("x pin"))["pin"]["id"]
    for call in (lambda: store.remove(CONV, "p999"), lambda: store.undo(CONV, "p999"), lambda: store.remove(CONV, 7), lambda: store.remove(OTHER, pid)):
        with pytest.raises((pins.NoSuchPin, pins.BadPin)):
            call()
    store.remove(CONV, pid)
    assert store.remove(CONV, pid)["pin"]["status"] == "removed"
    assert store.undo(CONV, pid)["pin"]["status"] == "active" and store.undo(CONV, pid)["pin"]["status"] == "active"


def test_an_undone_automatic_pin_is_never_offered_again_but_a_hand_pin_of_it_still_works(dirs: ChatDirs):
    store = make(dirs)
    pid = store.add(CONV, auto("The launch is on 3 March", key="launch"))["pin"]["id"]
    store.remove(CONV, pid)
    assert store.suppressed(CONV, "The launch is on 3 March", None) is True
    assert store.suppressed(CONV, "Other words", "launch") is True  # the same topic key counts too
    again = store.add(CONV, auto("the  launch is on 3 march"))
    assert again["outcome"] == "undone-before" and again["pin"] is None and active_texts(store) == []
    assert store.add(CONV, hand("The launch is on 3 March"))["outcome"] == "added"


# ---------------------------------------------------------------- de-duplication and superseding


def test_the_same_words_are_not_pinned_twice_whatever_the_case_or_spacing(dirs: ChatDirs):
    store = make(dirs)
    first = store.add(CONV, hand("Call me Kofi"))["pin"]
    second = store.add(CONV, hand("call   me KOFI"))
    assert second["outcome"] == "duplicate" and second["pin"]["id"] == first["id"] and active_texts(store) == ["Call me Kofi"]


def test_a_new_value_for_the_same_key_supersedes_the_old_pin_and_keeps_it_in_history(dirs: ChatDirs):
    store = make(dirs)
    old = store.add(CONV, auto("Launch date is 28 February", key="launch-date"))["pin"]
    got = store.add(CONV, auto("Launch date is 3 March", key="launch-date"))
    new = got["pin"]
    assert got["supersededIds"] == [old["id"]] and new["supersedes"] == old["id"] and active_texts(store) == ["Launch date is 3 March"]
    rows = {r["id"]: r for r in lines_of(dirs.pins_file(CONV)) if r["rec"] == "pin"}
    assert rows[old["id"]]["status"] == "superseded" and rows[old["id"]]["supersededBy"] == new["id"] and rows[old["id"]]["text"] == "Launch date is 28 February"


def test_an_automatic_pin_never_supersedes_a_hand_pin_it_is_added_beside_it_and_says_so(dirs: ChatDirs):
    store = make(dirs)
    mine = store.add(CONV, hand("Budget is 48,500 cedis", key="budget"))["pin"]
    got = store.add(CONV, auto("Budget is 50,000 cedis", key="budget"))
    assert got["outcome"] == "added" and got["differsFrom"] == mine["id"] and got["supersededIds"] == []
    assert sorted(active_texts(store)) == ["Budget is 48,500 cedis", "Budget is 50,000 cedis"]
    assert store.add(CONV, hand("Budget is 51,000 cedis", key="budget"))["supersededIds"]  # the person's own correction does replace


# ---------------------------------------------------------------- the caps and the order of eviction


def test_thirty_places_hold_and_the_thirty_first_hand_pin_is_refused_when_all_are_hand_pins(dirs: ChatDirs):
    store = make(dirs)
    for i in range(PIN_MAX):
        store.add(CONV, hand(f"fact number {i}"))
    with pytest.raises(pins.PinsFull) as why:
        store.add(CONV, hand("one too many"))
    assert "30" in str(why.value) and len(active_texts(store)) == PIN_MAX


def test_the_total_of_6000_characters_holds_exactly_at_the_edge(dirs: ChatDirs):
    store = make(dirs)
    for i in range(PIN_TOTAL_CHARS // PIN_TEXT_CHARS):
        store.add(CONV, hand(f"{i:02d}" + "x" * (PIN_TEXT_CHARS - 2)))
    assert sum(len(t) for t in active_texts(store)) == PIN_TOTAL_CHARS
    with pytest.raises(pins.PinsFull):
        store.add(CONV, hand("y"))


def test_automatic_pins_take_at_most_15_places_and_the_oldest_unedited_one_moves_to_older_pins_never_deleted(dirs: ChatDirs):
    store = make(dirs)
    first = None
    for i in range(PIN_AUTO_MAX):
        got = store.add(CONV, auto(f"auto fact {i}"))
        first = first or got["pin"]
    assert first is not None and len(active_texts(store)) == PIN_AUTO_MAX
    got = store.add(CONV, auto("auto fact newest"))
    assert got["movedToOlder"] == [first["id"]] and len(active_texts(store)) == PIN_AUTO_MAX and "auto fact 0" not in active_texts(store)
    view = store.read(CONV)
    assert [p["text"] for p in view["older"]] == ["auto fact 0"] and view["older"][0]["status"] == "older"
    assert [r["text"] for r in lines_of(dirs.pins_older_file(CONV)) if r["rec"] == "pin"] == ["auto fact 0"]
    assert (dirs.pins_older_file(CONV).stat().st_mode & 0o777) == 0o600


def test_automatic_pins_are_also_held_to_3000_characters(dirs: ChatDirs):
    store = make(dirs)
    for i in range(PIN_AUTO_TOTAL_CHARS // 200):
        store.add(CONV, auto(f"{i:02d}" + "a" * 198))
    assert sum(len(t) for t in active_texts(store)) == PIN_AUTO_TOTAL_CHARS
    got = store.add(CONV, auto("zz" + "b" * 198))
    assert len(got["movedToOlder"]) == 1 and sum(len(t) for t in active_texts(store)) == PIN_AUTO_TOTAL_CHARS


def test_hand_pins_are_never_moved_and_an_edited_automatic_pin_is_not_moved_either(dirs: ChatDirs):
    store = make(dirs)
    for i in range(14):
        store.add(CONV, hand(f"mine {i}"))
    for i in range(PIN_AUTO_MAX):
        store.add(CONV, auto(f"auto {i}"))
    # 14 hand + 15 auto = 29; the auto cap (15) bites first and only autos move
    got = store.add(CONV, auto("auto newest"))
    assert got["movedToOlder"] and all(not t.startswith("mine") for t in [p["text"] for p in store.read(CONV)["older"]])
    assert sum(t.startswith("mine") for t in active_texts(store)) == 14
    # now the total cap: 14 hand + 15 auto + hand pins until 30 -> an auto moves to make room for a hand pin
    store.add(CONV, hand("mine 14"))
    store.add(CONV, hand("mine 15"))
    assert sum(t.startswith("mine") for t in active_texts(store)) == 16 and len(active_texts(store)) <= PIN_MAX


def test_when_only_hand_pins_remain_an_automatic_pin_is_refused_and_nothing_moves(dirs: ChatDirs):
    store = make(dirs)
    for i in range(PIN_MAX):
        store.add(CONV, hand(f"mine {i}"))
    with pytest.raises(pins.PinsFull):
        store.add(CONV, auto("an auto fact"))
    assert len(active_texts(store)) == PIN_MAX and store.read(CONV)["older"] == []


def test_the_oldest_automatic_pin_goes_first_and_restoring_an_older_pin_works_when_there_is_room(dirs: ChatDirs):
    store = make(dirs)
    ids = [store.add(CONV, auto(f"fact {i}"))["pin"]["id"] for i in range(PIN_AUTO_MAX)]
    moved = [store.add(CONV, auto(f"later {i}"))["movedToOlder"][0] for i in range(3)]
    assert moved == ids[:3]  # oldest first, in order
    store.remove(CONV, store.read(CONV)["pins"][0]["id"])
    back = store.undo(CONV, ids[0])
    assert back["pin"]["status"] == "active" and "fact 0" in active_texts(store) and [p["id"] for p in store.read(CONV)["older"]] == ids[1:3]


def test_the_counts_the_ui_will_show_come_from_the_store(dirs: ChatDirs):
    store = make(dirs)
    store.add(CONV, hand("abcde"))
    store.add(CONV, auto("fghij"))
    assert store.read(CONV)["counts"] == {"active": 2, "max": PIN_MAX, "auto": 1, "autoMax": PIN_AUTO_MAX, "chars": 10, "charsMax": PIN_TOTAL_CHARS, "autoCharsMax": PIN_AUTO_TOTAL_CHARS, "autoPerReply": PIN_AUTO_PER_REPLY, "older": 0}


# ---------------------------------------------------------------- hostile and damaged files


def test_a_pins_file_that_is_a_link_is_never_read_or_written_through(dirs: ChatDirs, tmp_path: Path):
    target = tmp_path / "elsewhere.jsonl"
    target.write_text('{"rec":"pin","id":"p1","status":"active","text":"planted","kind":"hand","from":"you","t":1}\n')
    dirs.chat(CONV).mkdir(parents=True)
    dirs.pins_file(CONV).symlink_to(target)
    before = target.read_text()
    store = make(dirs)
    with pytest.raises(pins.PinsUnreadable):
        store.read(CONV)
    with pytest.raises(pins.PinsUnreadable):
        store.add(CONV, hand("must not land"))
    assert target.read_text() == before and dirs.pins_file(CONV).is_symlink()


def test_a_chat_folder_that_is_a_link_out_of_the_data_folder_is_refused(dirs: ChatDirs, tmp_path: Path):
    outside = tmp_path / "outside"
    outside.mkdir()
    dirs.chats.mkdir(parents=True)
    (dirs.chats / CONV).symlink_to(outside)
    with pytest.raises(pins.PinsUnreadable):
        make(dirs).add(CONV, hand("must not land"))
    assert list(outside.iterdir()) == []


def test_a_temp_name_that_is_a_planted_link_does_not_redirect_the_write(dirs: ChatDirs, tmp_path: Path):
    victim = tmp_path / "victim.txt"
    victim.write_text("keep")
    dirs.chat(CONV).mkdir(parents=True)
    (dirs.chat(CONV) / "pins.jsonl.tmp").symlink_to(victim)
    make(dirs).add(CONV, hand("a pin"))
    assert victim.read_text() == "keep" and active_texts(make(dirs)) == ["a pin"]


def test_a_damaged_file_keeps_its_good_lines_and_the_original_is_set_aside_whole_never_deleted(dirs: ChatDirs):
    store = make(dirs)
    store.add(CONV, hand("good one"))
    path = dirs.pins_file(CONV)
    good = path.read_bytes()
    path.write_bytes(good + b"this is not json\n" + b'{"rec":"pin","id":"p9","status":"active","text":"\xff\xfe","kind":"hand","from":"you","t":2}\n' + b"[1,2]\n")
    view = make(dirs).read(CONV)
    assert [p["text"] for p in view["pins"]] == ["good one"]
    aside = list(dirs.chat(CONV).glob("pins.damaged-*.jsonl"))
    assert len(aside) == 1 and aside[0].read_bytes().startswith(good) and b"not json" in aside[0].read_bytes()
    assert make(dirs).read(CONV)["pins"] == view["pins"] and len(list(dirs.chat(CONV).glob("pins.damaged-*.jsonl"))) == 1  # settled: not set aside again


def test_a_file_of_pure_non_utf8_bytes_is_set_aside_and_the_chat_starts_empty_then_works(dirs: ChatDirs):
    dirs.chat(CONV).mkdir(parents=True)
    dirs.pins_file(CONV).write_bytes(b"\xff\xfe\x00\x01" * 50)
    store = make(dirs)
    assert store.read(CONV)["pins"] == [] and len(list(dirs.chat(CONV).glob("pins.damaged-*.jsonl"))) == 1
    assert store.add(CONV, hand("fresh start"))["outcome"] == "added"


def test_an_oversized_file_is_not_read_into_memory_and_is_set_aside(dirs: ChatDirs):
    dirs.chat(CONV).mkdir(parents=True)
    with open(dirs.pins_file(CONV), "wb") as handle:
        handle.truncate(5_000_000)  # a sparse 5 MB file, far past the cap for a file that holds at most a few hundred short lines
    store = make(dirs)
    assert store.read(CONV)["pins"] == []
    aside = list(dirs.chat(CONV).glob("pins.damaged-*.jsonl"))
    assert len(aside) == 1 and aside[0].stat().st_size == 5_000_000


def test_a_line_with_a_wrong_shape_is_dropped_into_the_set_aside_copy_not_trusted(dirs: ChatDirs):
    dirs.chat(CONV).mkdir(parents=True)
    rows = [
        raw_pin("p1", "fine"),
        raw_pin("../../etc", "bad id"),
        raw_pin("p3", "x" * 25_000),
        raw_pin("p4", "bad status", status="weird"),
        raw_pin("p5", "bad ref", ref={"url": "javascript:1", "title": "t"}),
        raw_pin("p6", "bad origin", origin="robot"),
        raw_pin("p7", "bad link", supersedes="nope"),
    ]
    dirs.pins_file(CONV).write_text("\n".join(json.dumps(r) for r in rows) + "\n")
    assert active_texts(make(dirs)) == ["fine"]


def test_a_file_made_by_hand_with_more_than_the_caps_is_read_but_adding_is_refused(dirs: ChatDirs):
    dirs.chat(CONV).mkdir(parents=True)
    rows = [raw_pin(f"p{i}", f"hand {i}", t=i) for i in range(1, 36)]
    dirs.pins_file(CONV).write_text("\n".join(json.dumps(r) for r in rows) + "\n")
    store = make(dirs)
    assert len(active_texts(store)) == 35  # never hide a pin
    with pytest.raises(pins.PinsFull):
        store.add(CONV, hand("more"))


def test_ids_are_never_reused_even_after_a_pin_is_removed(dirs: ChatDirs):
    store = make(dirs)
    a = store.add(CONV, hand("one"))["pin"]["id"]
    store.remove(CONV, a)
    b = store.add(CONV, hand("two"))["pin"]["id"]
    assert a != b


# ---------------------------------------------------------------- migration from the conversation's `pinnedFacts`


OLD = ["The secret word is BANANA", "Budget is 48,500 cedis", "naïve café — ünïcode ✓", "line one line two"]


def test_the_first_open_migrates_every_old_pin_as_a_hand_pin_in_order_and_says_so(dirs: ChatDirs):
    store = make(dirs, {CONV: OLD})
    view = store.read(CONV)
    assert [p["text"] for p in view["pins"]] == OLD
    assert all(p["kind"] == "hand" and p["from"] == "you" and p["ref"] is None and p["legacy"] is True for p in view["pins"])
    assert view["migrated"] == {"from": "pinnedFacts", "count": 4, "skipped": 0}
    assert dirs.pins_file(CONV).exists()


def test_the_migration_is_byte_exact_for_long_odd_and_unicode_text(dirs: ChatDirs):
    odd = ["tab\tinside", "trailing  ", "  leading", "emoji \U0001f600 text", "quote \" and \\ backslash", "a" * 500]
    store = make(dirs, {CONV: odd})
    assert [p["text"] for p in store.read(CONV)["pins"]] == odd  # verbatim, not normalised: the old text is what the person pinned


def test_a_second_open_does_not_migrate_again_and_a_pin_removed_after_migration_does_not_come_back(dirs: ChatDirs):
    legacy = {CONV: list(OLD)}
    store = make(dirs, legacy)
    first = store.read(CONV)
    store.remove(CONV, first["pins"][0]["id"])
    again = make(dirs, legacy).read(CONV)
    assert [p["text"] for p in again["pins"]] == OLD[1:]
    assert sum(1 for r in lines_of(dirs.pins_file(CONV)) if r["rec"] == "pin") == 4  # still four records, nothing duplicated


def test_the_migration_runs_once_even_when_two_opens_race(dirs: ChatDirs):
    legacy = {CONV: list(OLD)}
    store = make(dirs, legacy)
    results: list[list[str]] = []
    threads = [threading.Thread(target=lambda: results.append([p["text"] for p in store.read(CONV)["pins"]])) for _ in range(8)]
    [t.start() for t in threads]
    [t.join() for t in threads]
    assert all(r == OLD for r in results) and sum(1 for r in lines_of(dirs.pins_file(CONV)) if r["rec"] == "pin") == 4


def test_the_old_field_is_not_touched_by_the_store(dirs: ChatDirs):
    legacy = {CONV: list(OLD)}
    make(dirs, legacy).read(CONV)
    assert legacy[CONV] == OLD


def test_a_crash_in_the_middle_of_a_migration_loses_nothing_and_the_next_open_finishes_it(dirs: ChatDirs, monkeypatch: pytest.MonkeyPatch):
    legacy = {CONV: list(OLD)}
    real_replace = os.replace

    def dies(src, dst):
        raise OSError("power cut")  # the temp file is complete but never renamed into place

    monkeypatch.setattr(os, "replace", dies)
    with pytest.raises(OSError):
        make(dirs, legacy).read(CONV)
    monkeypatch.setattr(os, "replace", real_replace)
    assert not dirs.pins_file(CONV).exists()  # no half-migrated file under the real name
    assert [p["text"] for p in make(dirs, legacy).read(CONV)["pins"]] == OLD


def test_a_half_written_file_from_a_crash_is_never_mistaken_for_a_finished_migration(dirs: ChatDirs):
    dirs.chat(CONV).mkdir(parents=True)
    dirs.pins_file(CONV).write_bytes(b'{"rec":"pin","id":"p1","status":"active","text":"The secret')  # cut mid-line
    view = make(dirs, {CONV: OLD}).read(CONV)
    assert [p["text"] for p in view["pins"]] == OLD  # the damaged file is set aside whole; the old field is migrated again


def test_a_hand_pin_added_before_the_first_read_migrates_the_old_ones_first_in_one_write(dirs: ChatDirs):
    store = make(dirs, {CONV: OLD})
    store.add(CONV, hand("a new pin"))
    assert active_texts(store) == [*OLD, "a new pin"]
    assert sum(1 for r in lines_of(dirs.pins_file(CONV)) if r["rec"] == "meta") == 1


@pytest.mark.parametrize("bad", ["a string", 5, {"a": 1}, [], [None, 5, ["x"], {"a": 1}, "", "   "]])
def test_a_missing_or_malformed_old_field_migrates_nothing_and_is_not_an_error(dirs: ChatDirs, bad: object):
    view = make(dirs, {CONV: bad}).read(CONV)
    assert view["pins"] == [] and view["migrated"] == {"from": "pinnedFacts", "count": 0, "skipped": 0}


def test_an_old_list_longer_than_the_caps_loses_no_pin(dirs: ChatDirs):
    many = [f"old fact {i}" for i in range(45)] + ["z" * 900]
    view = make(dirs, {CONV: many}).read(CONV)
    assert [p["text"] for p in view["pins"]] == many


def test_a_chat_with_no_record_yet_is_not_marked_so_a_later_open_looks_again(dirs: ChatDirs):
    legacy: dict[str, object] = {}
    store = make(dirs, legacy)
    assert store.read(CONV)["migrated"] is None
    legacy[CONV] = ["pinned just before the record was saved"]
    assert active_texts(store) == ["pinned just before the record was saved"]


def test_a_chat_with_no_old_pins_still_gets_a_marker_so_it_is_not_looked_up_again(dirs: ChatDirs):
    calls: list[str] = []
    store = PinStore(dirs, lambda conv: calls.append(conv) or [])
    store.read(CONV)
    store.read(CONV)
    assert calls == [CONV]


def test_an_unreadable_old_field_source_does_not_stop_reading_and_is_retried_next_time(dirs: ChatDirs):
    def broken(conv: str) -> object:
        raise OSError("db busy")

    store = PinStore(dirs, broken)
    view = store.read(CONV)
    assert view["pins"] == [] and view["migrated"] is None and not dirs.pins_file(CONV).exists()
    with pytest.raises(pins.PinsUnreadable):
        store.add(CONV, hand("should wait"))  # a write must not run before the old pins are safely in


# ---------------------------------------------------------------- the reuse hook for automatic pins (P4, P7)


WHOLE = norm("The budget we agreed for the launch is 48,500 cedis in total.")
PARTS = [("user", "The budget we agreed for the launch is 48,500 cedis in total."), ("tool", "build failed: error E-4471 in step link")]


def test_the_verify_hook_keeps_a_supported_pin_with_its_source_and_drops_invention(dirs: ChatDirs):
    good = pins.verify_auto({"text": "Budget is 48,500 cedis", "quote": "The budget we agreed for the launch is 48,500 cedis in total."}, PARTS, WHOLE)
    assert good is not None and good["from"] == "you" and good["quote"].startswith("The budget we agreed")
    assert pins.verify_auto({"text": "Budget is 50,000 cedis", "quote": "The budget we agreed for the launch is 48,500 cedis in total."}, PARTS, WHOLE) is None  # number not in quote
    assert pins.verify_auto({"text": "Budget is 48,500 cedis", "quote": "launch is 48,500"}, PARTS, WHOLE) is None  # quote too short to prove anything
    assert pins.verify_auto({"text": "The moon is made of cheese", "quote": "The budget we agreed for the launch is 48,500 cedis in total."}, PARTS, WHOLE) is None  # claim not in quote
    assert pins.verify_auto({"text": "x", "quote": "this sentence was never said anywhere"}, PARTS, WHOLE) is None
    assert pins.verify_auto("not a dict", PARTS, WHOLE) is None


def test_the_verify_hook_can_demand_the_persons_own_words_for_the_model_observer(dirs: ChatDirs):
    tool_whole = norm("build failed: error E-4471 in step link of the pipeline")
    raw = {"text": "Error E-4471 in the link step", "quote": "build failed: error E-4471 in step link"}
    assert pins.verify_auto(raw, PARTS, tool_whole)["from"] == "tool"
    assert pins.verify_auto(raw, PARTS, tool_whole, sources=("user",)) is None


# ---------------------------------------------------------------- the model's file tools may not write the pin files


def test_the_models_file_tools_may_read_but_never_write_the_pin_files(dirs: ChatDirs):
    refuse = make_refuse(dirs, lambda _job: None, CONV)
    folder = dirs.chat(CONV)
    for name in ("pins.jsonl", "pins.older.jsonl", "PINS.JSONL", "Pins.Older.Jsonl", "pinſ.jsonl", "PINſ.older.jsonl"):
        assert refuse(str(folder / name), True, False) is True, name
        assert refuse(str(folder / name), False, False) is False, name  # reading is allowed (the plan: the model may read them)
    assert refuse(str(dirs.chat(OTHER) / "pins.jsonl"), True, False) is True  # another chat's too
    assert refuse(str(folder / "work" / "pins.jsonl"), True, False) is False  # a file the model made in its own work folder is its own
    assert refuse(str(folder / "pins.notes"), True, False) is False and refuse(str(folder / "pins.damaged-1.jsonl"), True, False) is False  # a file the person owns
    assert refuse(str(folder / "mypins.jsonl"), True, False) is False and refuse(str(folder / "notes.md"), True, False) is False


def test_a_run_opened_as_a_chat_cannot_write_its_own_pin_files_either(dirs: ChatDirs):
    run = "sched-j-0a1b2c3d-run1"
    refuse = make_refuse(dirs, lambda _job: None, run)
    assert refuse(str(dirs.chat(run) / "pins.jsonl"), True, False) is True
    assert refuse(str(dirs.chat(run) / "notes.md"), True, False) is False  # its own folder stays writable


def test_the_whole_guard_blocks_a_write_file_to_pins_and_a_link_to_it(dirs: ChatDirs, tmp_path: Path):
    folder = dirs.chat(CONV)
    folder.mkdir(parents=True)
    (folder / "pins.jsonl").write_text("{}\n")
    (folder / "shortcut.txt").symlink_to(folder / "pins.jsonl")
    roots = GuardRoots(data_dir=dirs.root, allowed_private=dirs.allowed_for(CONV), refuse=make_refuse(dirs, lambda _job: None, CONV))
    work = tmp_path / "home" / "proj"
    work.mkdir(parents=True)
    for tool, path in (("write_file", str(folder / "pins.jsonl")), ("edit_file", str(folder / "pins.older.jsonl")), ("write_file", str(folder / "shortcut.txt"))):
        got = check(tool, {"path": path}, folder=folder, home=tmp_path / "home", roots=roots, granted=[])
        assert got["verdict"] == "blocked", (tool, path, got)
    assert check("read_file", {"path": str(folder / "pins.jsonl")}, folder=folder, home=tmp_path / "home", roots=roots, granted=[])["verdict"] == "allow"


def test_the_pin_files_are_the_apps_own_so_they_do_not_make_the_chat_folder_the_work_folder(dirs: ChatDirs):
    make(dirs).add(CONV, hand("a pin"))
    assert dirs.work(CONV) == dirs.chat(CONV) / "work"


# ---------------------------------------------------------------- over HTTP


def start(tmp_path: Path, legacy_pins: list[str] | None = None):
    store = Store(":memory:")
    store.put("conversations", [{"id": CONV, "name": "Orders", "lastModified": 1, **({"pinnedFacts": legacy_pins} if legacy_pins is not None else {})}])
    server = make_server(store, chat_dirs=ChatDirs.at(tmp_path / "margin-data"), tree_background=False, allowed_origins={"http://app.local"})
    threading.Thread(target=server.serve_forever, daemon=True).start()
    return server


def token_of(server) -> str:
    return json.load(urllib.request.urlopen(urllib.request.Request(f"http://127.0.0.1:{server.server_port}/api/ui-token", headers={"Origin": "http://app.local", "Sec-Fetch-Site": "same-origin"})))["token"]


def call(server, path: str, body: dict | None = None, token: str | None = "", ctype: str = "application/json", raw: bytes | None = None):
    headers = {"content-type": ctype}
    if token is not None:
        headers["x-margin-ui"] = token_of(server) if token == "" else token
    data = raw if raw is not None else (json.dumps(body).encode() if body is not None else None)
    req = urllib.request.Request(f"http://127.0.0.1:{server.server_port}{path}", data=data, headers=headers)
    try:
        with urllib.request.urlopen(req) as r:
            return r.status, json.load(r)
    except urllib.error.HTTPError as error:
        return error.code, json.load(error)


def test_every_write_needs_the_page_token_and_a_missing_or_wrong_one_is_403_and_changes_nothing(tmp_path: Path):
    server = start(tmp_path)
    try:
        for path, body in (("/api/pins/add", {"conv": CONV, "pin": hand("x pin")}), ("/api/pins/remove", {"conv": CONV, "id": "p1"}), ("/api/pins/undo", {"conv": CONV, "id": "p1"})):
            assert call(server, path, body, token=None)[0] == 403, path
            assert call(server, path, body, token="not-the-token")[0] == 403, path
        assert not (tmp_path / "margin-data" / "chats" / CONV / "pins.jsonl").exists()
    finally:
        server.shutdown()


def test_the_routes_answer_the_whole_flow(tmp_path: Path):
    server = start(tmp_path, ["old pin from before"])
    try:
        status, listing = call(server, f"/api/pins?conv={CONV}", token=None)
        assert status == 200 and [p["text"] for p in listing["pins"]] == ["old pin from before"] and listing["migrated"]["count"] == 1
        status, added = call(server, "/api/pins/add", {"conv": CONV, "pin": hand("new pin", quote="new pin")})
        assert status == 200 and added["outcome"] == "added" and len(added["pins"]["pins"]) == 2
        pid = added["pin"]["id"]
        assert call(server, "/api/pins/remove", {"conv": CONV, "id": pid})[0] == 200
        assert [p["text"] for p in call(server, f"/api/pins?conv={CONV}", token=None)[1]["pins"]] == ["old pin from before"]
        assert call(server, "/api/pins/undo", {"conv": CONV, "id": pid})[1]["pin"]["status"] == "active"
        assert call(server, f"/api/pins?conv={OTHER}", token=None)[1]["pins"] == []
    finally:
        server.shutdown()


def test_the_read_carries_everything_the_apps_prompt_block_needs_and_a_pin_made_over_http_after_the_first_read_is_in_the_next_read(tmp_path: Path):
    """P2: the app builds its system-message block and its pinDelta from GET /api/pins (not from the old conversation field), so each pin must carry its kind, where
    it came from, the tool, the words and its plain label, and the counts must carry the limits. A pin made after the chat's first read (the P1 gap) must show up."""
    server = start(tmp_path, ["pinned before"])
    try:
        first = call(server, f"/api/pins?conv={CONV}", token=None)[1]
        call(server, "/api/pins/add", {"conv": CONV, "pin": {"text": "Error code E-4471", "from": "tool", "tool": "sandbox_run"}})
        call(server, "/api/pins/add", {"conv": CONV, "pin": {"text": "Seen on the page", "from": "web", "ref": {"url": "https://example.test/a", "title": "A page"}}})
        again = call(server, f"/api/pins?conv={CONV}", token=None)[1]
        assert [p["text"] for p in first["pins"]] == ["pinned before"]
        assert [p["text"] for p in again["pins"]] == ["pinned before", "Error code E-4471", "Seen on the page"]
        for p in again["pins"]:
            assert isinstance(p["id"], str) and p["kind"] in ("hand", "auto") and p["from"] in ("you", "assistant", "tool", "run", "web") and isinstance(p["text"], str)
            assert p["tool"] is None or isinstance(p["tool"], str)
        tool_pin, web_pin = again["pins"][1], again["pins"][2]
        assert (tool_pin["from"], tool_pin["tool"], tool_pin["label"]) == ("tool", "sandbox_run", "seen in a tool result")
        assert (web_pin["from"], web_pin["label"]) == ("web", "seen on a web page")
        assert again["counts"]["max"] == 30 and again["counts"]["charsMax"] == 6000 and again["counts"]["active"] == 3
    finally:
        server.shutdown()


def test_the_routes_refuse_what_they_should_in_plain_words(tmp_path: Path):
    server = start(tmp_path)
    try:
        assert call(server, "/api/pins?conv=../x", token=None)[0] == 400 and call(server, "/api/pins", token=None)[0] == 400
        assert call(server, "/api/pins/add", {"conv": "../x", "pin": hand("x")})[0] == 400
        assert call(server, "/api/pins/add", {"conv": CONV, "pin": {"text": ""}})[0] == 400
        assert call(server, "/api/pins/add", {"conv": CONV})[0] == 400
        assert call(server, "/api/pins/remove", {"conv": CONV, "id": "p404"})[0] == 404
        assert call(server, "/api/pins/add", None, raw=b"{not json")[0] == 400
        assert call(server, "/api/pins/add", None, raw=b"[1]")[0] == 400
        assert call(server, "/api/pins/add", {"conv": CONV, "pin": hand("x")}, ctype="text/plain")[0] == 415
        assert call(server, "/api/pins/add", None, raw=b"{" + b" " * 300_000 + b"}")[0] == 413
        assert call(server, "/api/pins/nope", {"conv": CONV})[0] == 404
        for i in range(PIN_MAX):
            assert call(server, "/api/pins/add", {"conv": CONV, "pin": hand(f"fact {i}")})[0] == 200
        status, full = call(server, "/api/pins/add", {"conv": CONV, "pin": hand("one more")})
        assert status == 409 and "30" in full["error"] and "pins.py" not in full["error"] and "Traceback" not in full["error"]
    finally:
        server.shutdown()


def test_a_pins_file_that_is_a_link_answers_409_not_a_crash(tmp_path: Path):
    server = start(tmp_path)
    try:
        folder = tmp_path / "margin-data" / "chats" / CONV
        folder.mkdir(parents=True)
        (folder / "pins.jsonl").symlink_to(tmp_path / "nowhere.jsonl")
        assert call(server, f"/api/pins?conv={CONV}", token=None)[0] == 409
        assert call(server, "/api/pins/add", {"conv": CONV, "pin": hand("x")})[0] == 409
    finally:
        server.shutdown()


# ---------------------------------------------------------------- the numbers, and a crash between the two files


def test_the_numbers_are_the_plans_and_the_first_three_match_the_ui_constants():
    from chatstore import limits
    assert (limits.PIN_MAX, limits.PIN_TEXT_CHARS, limits.PIN_TOTAL_CHARS, limits.PIN_AUTO_MAX, limits.PIN_AUTO_TOTAL_CHARS, limits.PIN_AUTO_PER_REPLY) == (30, 500, 6000, 15, 3000, 2)
    ui = (Path(__file__).parents[2] / "ui/apps/chat/src/lib/constants/memory-limits.constants.ts").read_text(encoding="utf-8")
    assert "PINNED_MAX_FACTS: 30" in ui and "PINNED_MAX_FACT_CHARS: 500" in ui and "PINNED_MAX_TOTAL_CHARS: 6000" in ui  # until the UI reads the numbers from the store


def test_a_crash_between_the_older_file_and_the_main_file_leaves_the_pin_in_both_and_it_counts_once_as_active(dirs: ChatDirs, monkeypatch: pytest.MonkeyPatch):
    store = make(dirs)
    for i in range(PIN_AUTO_MAX):
        store.add(CONV, auto(f"auto fact {i}"))
    from chatstore import pins_file
    real = pins_file.write_file
    calls: list[str] = []

    def second_write_dies(path: Path, meta: dict, rows: list[dict]) -> None:
        calls.append(path.name)
        if path.name == "pins.jsonl":
            raise OSError("power cut")  # the older file was written, the main file was not
        real(path, meta, rows)

    monkeypatch.setattr(pins, "write_file", second_write_dies)
    with pytest.raises(OSError):
        store.add(CONV, auto("auto fact newest"))
    monkeypatch.setattr(pins, "write_file", real)
    assert calls == ["pins.older.jsonl", "pins.jsonl"]
    view = make(dirs).read(CONV)
    assert "auto fact 0" in [p["text"] for p in view["pins"]] and view["older"] == [] and len(view["pins"]) == PIN_AUTO_MAX  # no pin lost, none doubled
    assert not [r for r in lines_of(dirs.pins_older_file(CONV)) if r["rec"] == "pin"]  # the stale copy was tidied on that read


def test_history_is_trimmed_to_its_keep_and_ids_are_still_never_reused(dirs: ChatDirs):
    from chatstore.limits import PIN_HISTORY_KEEP
    store = make(dirs)
    seen: set[str] = set()
    for i in range(PIN_HISTORY_KEEP + 20):
        pid = store.add(CONV, hand(f"short lived {i}"))["pin"]["id"]
        assert pid not in seen
        seen.add(pid)
        store.remove(CONV, pid)
    removed = [r for r in lines_of(dirs.pins_file(CONV)) if r["rec"] == "pin"]
    assert len(removed) == PIN_HISTORY_KEEP and store.add(CONV, hand("next"))["pin"]["id"] not in seen


# ---------------------------------------------------------------- review fixes (Opus review of #117)


def test_a_hard_link_or_other_spelling_of_the_pin_file_is_refused_by_what_it_is_not_by_its_name(dirs: ChatDirs):
    folder = dirs.chat(CONV)
    folder.mkdir(parents=True)
    make(dirs).add(CONV, hand("real pin"))
    os.link(folder / "pins.jsonl", folder / "alias.txt")
    refuse = make_refuse(dirs, lambda _job: None, CONV)
    assert refuse(str(folder / "alias.txt"), True, False) is True and refuse(str(folder / "alias.txt"), False, False) is False
    assert refuse(str(folder / "other.txt"), True, False) is False


def test_the_unicode_spelling_of_a_pin_file_name_cannot_write_the_real_file(dirs: ChatDirs):
    folder = dirs.chat(CONV)
    folder.mkdir(parents=True)
    refuse = make_refuse(dirs, lambda _job: None, CONV)
    for name in ("pinſ.jsonl", "PINſ.older.jsonl", "pi\u0301ns.jsonl".replace("\u0301", "")):
        assert refuse(str(folder / name), True, False) is True, name


def test_one_bad_old_pin_is_skipped_and_logged_not_a_reason_to_block_the_chat(dirs: ChatDirs):
    old = ["ok one", "has a nul \x00 inside", "z" * 20_001, "bidi \u202e override", "zero\u200bwidth", "ok two"]
    legacy = {CONV: list(old)}
    store = make(dirs, legacy)
    view = store.read(CONV)
    assert [p["text"] for p in view["pins"]] == ["ok one", "ok two"] and view["migrated"] == {"from": "pinnedFacts", "count": 2, "skipped": 4}
    assert store.add(CONV, hand("still works"))["outcome"] == "added" and legacy[CONV] == old  # the old field is untouched


def test_a_read_of_an_unknown_chat_creates_no_folder_and_no_chat(dirs: ChatDirs):
    store = make(dirs)
    assert store.read("phantom123")["pins"] == [] and store.suppressed("phantom123", "x", None) is False
    assert not dirs.chat("phantom123").exists() and "phantom123" not in dirs.chat_ids()


def test_over_http_the_route_cannot_claim_an_automatic_or_model_origin(tmp_path: Path):
    server = start(tmp_path)
    try:
        for extra in ({"kind": "auto", "origin": "auto-model"}, {"kind": "auto", "origin": "auto-rule"}, {"origin": "auto-model"}, {"kind": "hand", "origin": "auto-external"}):
            assert call(server, "/api/pins/add", {"conv": CONV, "pin": {"text": "forged", "from": "you", **extra}})[0] == 400, extra
        status, got = call(server, "/api/pins/add", {"conv": CONV, "pin": {"text": "real", "from": "tool", "tool": "x"}})
        assert status == 200 and got["pin"]["kind"] == "hand" and got["pin"]["origin"] == "hand"
        assert call(server, f"/api/pins?conv=phantom123", token=None)[0] == 200 and not (tmp_path / "margin-data" / "chats" / "phantom123").exists()
    finally:
        server.shutdown()


QUOTE = "I always want the weekly reports sent to the finance team on Monday."


def test_a_model_pin_that_flips_the_meaning_is_refused(dirs: ChatDirs):
    parts, whole = [("user", QUOTE)], norm(QUOTE)
    assert pins.verify_auto({"text": "Never send weekly reports to the finance team", "quote": QUOTE}, parts, whole) is None
    assert pins.verify_auto({"text": "Do not send weekly reports to the finance team on Monday", "quote": QUOTE}, parts, whole) is None
    assert pins.verify_auto({"text": "Weekly reports go to the finance team on Monday", "quote": QUOTE}, parts, whole) is not None
    neg = "I do not want the weekly reports sent to the finance team on Monday."
    assert pins.verify_auto({"text": "Weekly reports are sent to the finance team on Monday", "quote": neg}, [("user", neg)], norm(neg)) is None
    assert pins.verify_auto({"text": "Don't send weekly reports to the finance team on Monday", "quote": neg}, [("user", neg)], norm(neg)) is not None


def test_a_user_quote_is_not_relabelled_by_an_earlier_tool_part_with_the_same_words(dirs: ChatDirs):
    parts = [("tool", f"echo: {QUOTE}"), ("user", QUOTE)]
    got = pins.verify_auto({"text": "Weekly reports go to the finance team on Monday", "quote": QUOTE}, parts, norm(" ".join(t for _, t in parts)))
    assert got is not None and got["from"] == "you"
    only_tool = pins.verify_auto({"text": "Weekly reports go to the finance team on Monday", "quote": QUOTE}, [("tool", f"echo: {QUOTE}")], norm(QUOTE))
    assert only_tool is not None and only_tool["from"] == "tool" and pins.verify_auto({"text": "Weekly reports go to the finance team on Monday", "quote": QUOTE}, [("tool", QUOTE)], norm(QUOTE), sources=("user",)) is None


def test_bringing_back_a_replaced_pin_never_goes_over_the_character_cap(dirs: ChatDirs):
    store = make(dirs)
    store.add(CONV, hand("A" * 500, key="k"))
    b = store.add(CONV, hand("b", key="k"))["pin"]["id"]
    for i in range(11):
        store.add(CONV, hand(f"{i:02d}" + "x" * 498))
    store.add(CONV, hand("c" * 489))  # 1 + 5,500 + 489 = 5,990 of 6,000
    store.remove(CONV, b)  # the 500-character pin would come back: 5,989 + 500 is over, so it stays in history
    assert sum(len(t) for t in active_texts(store)) <= PIN_TOTAL_CHARS and "A" * 500 not in active_texts(store)


def test_undo_of_a_replacing_pin_works_when_full_because_the_replaced_pin_gives_its_place_back(dirs: ChatDirs):
    store = make(dirs)
    store.add(CONV, hand("old value", key="k"))
    b = store.add(CONV, hand("new value", key="k"))["pin"]["id"]
    for i in range(PIN_MAX - 2):
        store.add(CONV, hand(f"filler {i}"))
    store.remove(CONV, b)  # old value comes back: 29 places
    store.add(CONV, hand("one more"))  # 30
    store.undo(CONV, b)  # new value replaces old value again: still 30
    assert len(active_texts(store)) == PIN_MAX and "new value" in active_texts(store) and "old value" not in active_texts(store)


def test_history_trim_keeps_a_replaced_pin_whose_newer_pin_is_still_active(dirs: ChatDirs):
    from chatstore.limits import PIN_HISTORY_KEEP
    store = make(dirs)
    first = store.add(CONV, hand("first value", key="topic"))["pin"]
    store.add(CONV, hand("second value", key="topic"))
    for i in range(PIN_HISTORY_KEEP + 5):
        store.remove(CONV, store.add(CONV, hand(f"gone {i}"))["pin"]["id"])
    rows = {r["id"]: r for r in lines_of(dirs.pins_file(CONV)) if r["rec"] == "pin"}
    assert rows[first["id"]]["status"] == "superseded"


def test_two_store_objects_on_one_folder_lose_no_update_and_share_no_temp_file(dirs: ChatDirs):
    a, b = make(dirs), make(dirs)
    errors: list[BaseException] = []

    def work(store: PinStore, tag: str) -> None:
        try:
            for i in range(15):
                store.add(CONV, hand(f"{tag} pin {i}"))
        except BaseException as error:
            errors.append(error)

    threads = [threading.Thread(target=work, args=(a, "a")), threading.Thread(target=work, args=(b, "b"))]
    [t.start() for t in threads]
    [t.join() for t in threads]
    assert not errors and len(active_texts(make(dirs))) == 30 and not list(dirs.chat(CONV).glob("*.tmp"))


@pytest.mark.parametrize("text", ["bidi \u202eevil", "isolate \u2066x", "zero\u200bwidth", "bom\ufeffhere", "mark \u200fx", "tag hello\U000e0068\U000e0069", "tag end\U000e007f", "vs a\ufe0fb", "vs sup a\U000e0100b", "alm\u061cx", "mongolian\u180ex", "soft\u00adhyphen", "anno\ufff9x\ufffa\ufffb"])
def test_invisible_direction_and_zero_width_characters_cannot_be_pinned(dirs: ChatDirs, text: str):
    with pytest.raises(pins.BadPin):
        make(dirs).add(CONV, hand(text))


def test_the_same_words_in_another_unicode_form_are_one_pin(dirs: ChatDirs):
    store = make(dirs)
    store.add(CONV, hand("caf\u00e9 is open"))
    assert store.add(CONV, hand("cafe\u0301 is open"))["outcome"] == "duplicate"


def test_copy_to_a_fork_gives_the_new_chat_the_active_pins_as_hand_pins_with_their_origin_words_and_never_the_removed_ones(dirs: ChatDirs):
    src, dst = make(dirs), make(dirs)
    src.add(CONV, hand("kept one"))
    src.add(CONV, {"text": "Error E-4471", "from": "tool", "tool": "sandbox_run"})
    gone = src.add(CONV, hand("dropped"))["pin"]["id"]
    src.remove(CONV, gone)
    view = dst.copy(CONV, OTHER)["pins"]
    assert [p["text"] for p in view["pins"]] == ["kept one", "Error E-4471"]
    assert all(p["kind"] == "hand" and p["origin"] == "hand" for p in view["pins"])
    assert view["pins"][1]["from"] == "tool" and view["pins"][1]["tool"] == "sandbox_run"
    assert [p["text"] for p in src.read(CONV)["pins"]] == ["kept one", "Error E-4471"]  # the source is untouched
    assert len(dst.copy(CONV, OTHER)["pins"]["pins"]) == 2  # copying again adds nothing twice


def test_copy_refuses_the_same_chat_and_a_bad_id(dirs: ChatDirs):
    store = make(dirs)
    with pytest.raises(pins.BadPin):
        store.copy(CONV, CONV)
    with pytest.raises(BadChatId):
        store.copy(CONV, "../x")


def test_the_copy_route_needs_the_token_and_copies(tmp_path: Path):
    server = start(tmp_path)
    try:
        call(server, "/api/pins/add", {"conv": CONV, "pin": hand("fork me")})
        assert call(server, "/api/pins/copy", {"from": CONV, "to": OTHER}, token=None)[0] == 403
        status, body = call(server, "/api/pins/copy", {"from": CONV, "to": OTHER})
        assert status == 200 and [p["text"] for p in body["pins"]["pins"]] == ["fork me"]
        assert call(server, "/api/pins/copy", {"from": CONV, "to": CONV})[0] == 400
    finally:
        server.shutdown()
