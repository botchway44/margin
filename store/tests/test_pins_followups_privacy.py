"""Pins follow-ups (C-202), review fixes: sensitive and health sentences are never pinned (rules path and model path), never shown to the model, and never sent to an
outside writer; id words are denied only when they are somebody's own. Temporary folders and fakes only."""

import json
from pathlib import Path

import pytest
from test_pin_observer import Rig as ObserverRig  # noqa: F401  (fixtures below build on it)
from test_pin_observer import fake_cli, rig  # noqa: F401

from chatstore.autopin_deny import denied
from chatstore.autopin_rules import health_related
from chatstore.autopins import AutoPins
from chatstore.chatdirs import ChatDirs
from chatstore.pin_observer import PinObserver, Proposal
from chatstore.pins import PinStore
from chatstore.prefs import Prefs

CONV = "9ad6d2a6-aaaa-bbbb-cccc-0123456789ab"
NEUTRAL = "We are planning the Accra office move for early spring."  # 10 words, nothing the code rules pin
PHRASES = ["My date-of-birth is 4/5/90.", "My date of birth is 4 May 1990.", "The code word for the vault is pineapple, remember it.", "Our safe word is banana, remember that.",
           "I take metformin twice every day.", "I take Adderall daily.", "I'm on lexapro.", "I have high blood pressure.", "My blood type is O negative.",
           "My passport number is on the blue form.", "My ghana card number is with my lawyer.", "My bank account number is at the Accra branch.", "My password is a long phrase about rivers."]


def msg(role: str, text: str, mid: str, ts: int) -> dict:
    return {"id": mid, "role": role, "content": text, "timestamp": ts}


class Recorder(PinObserver):
    """A stand-in for the model observer: records what it is shown and, like a model that misbehaves, proposes a quote of the denied phrase."""

    def __init__(self, phrase: str) -> None:
        self.phrase, self.shown = phrase, []

    def propose(self, sentences, still_ok, outside_trim=lambda s: s):
        self.shown.extend(sentences)
        return Proposal({"text": self.phrase, "quote": self.phrase, "key": None}, "auto-model", "local", False, [self.phrase, *sentences]), None


@pytest.fixture
def pair(tmp_path: Path):
    return PinStore(ChatDirs.at(tmp_path / "d"), lambda conv: None), Prefs(tmp_path / "p.json")


@pytest.mark.parametrize("phrase", PHRASES)
def test_the_rules_path_never_pins_it(pair, phrase: str):
    store, prefs = pair
    assert denied(phrase)
    assert AutoPins(store, prefs).observe(CONV, [msg("user", phrase, "u1", 1), msg("assistant", "Ok.", "a1", 2)])["made"] == []


@pytest.mark.parametrize("phrase", PHRASES)
def test_the_model_path_never_pins_it_and_never_sees_it(pair, phrase: str):
    store, prefs = pair
    observer = Recorder(phrase)
    out = AutoPins(store, prefs, observer=observer).observe(CONV, [msg("user", f"{phrase} {NEUTRAL}", "u1", 1), msg("assistant", "Ok.", "a1", 2)])
    assert out["made"] == [] and observer.shown == [NEUTRAL]  # asked once, with only the clean sentence


@pytest.mark.parametrize("phrase", PHRASES[:9])
def test_an_outside_writer_never_receives_it(rig, tmp_path: Path, phrase: str):  # noqa: F811
    script, marker = fake_cli(tmp_path, "claude", {})
    rig.providers.binaries = {"claude": str(script)}
    rig.providers.choose("claude", "", True)
    rig.auto.observe(CONV, [msg("user", f"{phrase} {NEUTRAL}", "u1", 1), msg("assistant", "Noted, that gives us a clear timeline to plan around.", "a1", 2)])
    sent = marker.read_text() if marker.exists() else ""
    assert phrase.rstrip(".,") not in sent and NEUTRAL in sent  # the writer ran (positive control) and got only the clean sentence


def test_the_local_model_does_not_receive_health_sentences_either(rig, tmp_path: Path):  # noqa: F811
    rig.small.content = "{}"
    rig.auto.observe(CONV, [msg("user", f"I take metformin twice every day. {NEUTRAL}", "u1", 1), msg("assistant", "Noted, that gives us a clear timeline to plan around.", "a1", 2)])
    body = json.dumps(rig.small.requests)
    assert len(rig.small.requests) == 1 and "metformin" not in body and "Accra" in body


@pytest.mark.parametrize("line", ["Our ID number format is UUID v4.", "The id number column is the first field of the table.", "Our passport office hours are on the wall."])
def test_id_words_that_are_not_somebodys_own_number_are_not_denied(line: str):
    assert not denied(line)


@pytest.mark.parametrize("line", ["My national id is on the blue card.", "Your passport number is in the drawer.", "My ID number is in the safe.", "My tax id is with the accountant."])
def test_somebodys_own_id_words_are_denied(line: str):
    assert denied(line)


def test_medicine_and_condition_words_are_health_words():
    assert all(health_related(t) for t in ["I take metformin daily.", "I'm on lexapro.", "I have high blood pressure.", "My blood type is O negative.", "I take Adderall."])
    assert not health_related("We are planning the Accra office move for early spring.")
