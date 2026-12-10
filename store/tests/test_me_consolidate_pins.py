"""C-253 and C-252: the consolidation learns from a chat's ACTIVE pins, and it never calls a writer that leaves this computer (owner decision 2026-12-10)."""

from __future__ import annotations

import json
from pathlib import Path

import pytest

from chatstore import sourcelog
from chatstore.pins_file import write_file
from test_me_consolidate import NOW, A_GOAL, FakeProviders, World, Writer, build, spanish

META = {"rec": "meta", "v": 1, "migrated": True, "count": 0, "skipped": 0, "next": 9}
PIN_TEXT = "I want to speak Spanish regularly and hold a real conversation by June."


def pin(pid: str, text: str, status: str = "active", kind: str = "hand") -> dict:
    return {"rec": "pin", "id": pid, "t": 1, "status": status, "kind": kind, "origin": "hand" if kind == "hand" else "auto-model", "from": "you", "tool": None, "text": text,
            "quote": None, "ref": None, "key": None, "supersedes": None, "supersededBy": None, "edited": False, "legacy": False}


def pins_for(world: World, conv: str, pins: list[dict]) -> None:
    write_file(world.dirs.pins_file(conv), META, pins)


@pytest.fixture
def world(tmp_path: Path) -> World:
    return World(tmp_path)


def test_a_chat_with_only_pins_sends_them_and_a_line_quoting_a_pin_is_written(world: World):
    world.chat("c-a", said=False)
    pins_for(world, "c-a", [pin("p1", PIN_TEXT)])
    request_pick = lambda request: {"lines": [{"chat": c["id"], "text": PIN_TEXT, "quote": PIN_TEXT, "key": "spanish goal"} for c in request["chats"] if "Spanish" in c["pins"]]}  # noqa: E731
    writer = Writer(request_pick)
    outcome = build(world, writer).run()
    assert outcome.status == "ok" and writer.requests and PIN_TEXT in writer.requests[0]["chats"][0]["pins"]
    assert writer.requests[0]["chats"][0]["notes"] == ""  # its own label: the writer can tell a pin from a note
    assert outcome.record is not None and [a["text"] for a in outcome.record["added"]] == [PIN_TEXT]
    assert PIN_TEXT in (world.dirs.me / "notes.md").read_text()


def test_a_model_written_automatic_pin_is_sent_but_never_the_source_of_a_written_line(world: World):
    world.chat("c-a", said=False)
    pins_for(world, "c-a", [pin("p1", PIN_TEXT, kind="auto")])
    writer = Writer(lambda r: {"lines": [{"chat": c["id"], "text": PIN_TEXT, "quote": PIN_TEXT, "key": "spanish goal"} for c in r["chats"]]})
    outcome = build(world, writer).run()
    assert PIN_TEXT in writer.text and outcome.record is not None and outcome.record["added"] == [] and len(outcome.record["proposals"]) == 1
    assert not (world.dirs.me / "notes.md").exists()


def test_a_quote_that_is_in_no_text_of_that_chat_is_still_dropped(world: World):
    world.chat("c-a", said=False)
    pins_for(world, "c-a", [pin("p1", PIN_TEXT)])
    made_up = "I am planning to learn the cello starting in March."
    writer = Writer(lambda r: {"lines": [{"chat": c["id"], "text": made_up, "quote": made_up, "key": "cello goal"} for c in r["chats"]]})
    outcome = build(world, writer).run()
    assert outcome.record is None and not (world.dirs.me / "notes.md").exists()


def test_removed_replaced_and_older_pins_are_not_sent(world: World):
    world.chat("c-a", notes=A_GOAL)
    pins_for(world, "c-a", [pin("p1", "ACTIVE-PIN-TEXT about my goals today."), pin("p2", "REMOVED-PIN-TEXT about my goals.", "removed"),
                            pin("p3", "REPLACED-PIN-TEXT about my goals.", "superseded"), pin("p4", "OLDER-PIN-TEXT about my goals.", "older")])
    writer = Writer()
    build(world, writer).run()
    assert "ACTIVE-PIN-TEXT" in writer.text
    for gone in ("REMOVED-PIN-TEXT", "REPLACED-PIN-TEXT", "OLDER-PIN-TEXT"):
        assert gone not in writer.text, gone


def test_pins_pass_the_same_secret_and_health_filter(world: World):
    token = "ghp" + "_" + "Z9y8X7w6V5u4T3s2R1q0"
    world.chat("c-a", said=False)
    pins_for(world, "c-a", [pin("p1", PIN_TEXT), pin("p2", f"My api key is {token} for the course site."), pin("p3", "I take medication for my diabetes every morning.")])
    writer = Writer()
    build(world, writer).run()
    assert "Spanish" in writer.text and token not in writer.text and "diabetes" not in writer.text


@pytest.mark.parametrize("name", ["claude", "codex"])
def test_an_outside_writer_is_never_called_even_when_allowed(world: World, monkeypatch: pytest.MonkeyPatch, name: str):
    world.chat("c-a", notes=A_GOAL)
    pins_for(world, "c-a", [pin("p1", PIN_TEXT)])
    log: list[str] = []
    monkeypatch.setattr(sourcelog, "write", lambda source, event, **fields: log.append(f"{source}.{event}"))
    outside = Writer(spanish, name=name)
    outcome = build(world, outside, providers=FakeProviders(name, True)).run()
    assert outside.requests == []  # the recording writer was never called
    assert outcome.status == "ok" and outcome.error == "" and outcome.record is None
    assert "only the model on this computer" in outcome.answer and "did not run" in outcome.answer and name.capitalize() in outcome.answer
    assert not (world.dirs.me / "notes.md").exists()
    assert "scheduler.consolidate.outside_writer_skipped" in log


def test_the_outside_check_is_not_only_for_a_writer_the_person_chose(world: World):
    world.chat("c-a", notes=A_GOAL)
    outside = Writer(spanish, name="claude")
    assert build(world, outside, providers=None).run().status == "ok" and outside.requests == []  # no providers object: still never called


def test_the_local_writer_still_works_with_notes_and_pins(world: World):
    world.chat("c-a", notes=A_GOAL)
    pins_for(world, "c-a", [pin("p1", "I like worked examples first, then the rule.")])
    writer = Writer(spanish)
    outcome = build(world, writer).run()
    assert outcome.status == "ok" and outcome.record is not None and outcome.record["external"] is False and len(writer.requests) == 1
    request = json.loads(json.dumps(writer.requests[0]))
    assert "Spanish" in request["chats"][0]["notes"] and "worked examples" in request["chats"][0]["pins"]
    assert NOW  # the clock the world uses
