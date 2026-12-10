"""Pins follow-ups (C-202), review fixes: sensitive and health sentences are never pinned (rules path and model path), never shown to the model, and never sent to an
outside writer; id words are denied only when they are somebody's own. Temporary folders and fakes only."""

import json
from pathlib import Path

import pytest
from test_pin_observer import Rig as ObserverRig  # noqa: F401  (fixtures below build on it)
from test_pin_observer import fake_cli, rig  # noqa: F401

from chatstore.autopin_deny import denied, outside_unsafe
from chatstore.autopin_rules import health_related
from chatstore.me_consolidate import filtered
from chatstore.autopins import AutoPins
from chatstore.chatdirs import ChatDirs
from chatstore.pin_observer import PinObserver, Proposal
from chatstore.pins import PinStore
from chatstore.prefs import Prefs

CONV = "9ad6d2a6-aaaa-bbbb-cccc-0123456789ab"
NEUTRAL = "We are planning the Accra office move for early spring."  # 10 words, nothing the code rules pin
WORK = "The npm lint script and the pytest suite both run before each commit to main."  # the one kind of sentence an outside writer is given
PHRASES = ["My date-of-birth is 4/5/90.", "My date of birth is 4 May 1990.", "The code word for the vault is pineapple, remember it.", "Our safe word is banana, remember that.",
           "I take metformin twice every day.", "I take Adderall daily.", "I'm on lexapro.", "I have high blood pressure.", "My blood type is O negative.",
           "I take lamotrigine every morning.", "I take Quorbexin every morning.", "I'm on Velmatrex now.", "I'm on Ozempic now.", "I use an EpiPen.", "I see a counsellor weekly.", "SSN: 123-45-6789.", "Passport: G1234567.", "My PIN is 4821.",
           "Her passport number is G1234567.", "PIN - 4821.", "PIN #4821.", "Date of birth 4 May 1990.", "S.S.N: 123-45-6789.", "Social: 123-45-6789.", "Social security 123-45-6789.", "Mon code pin est 4821.",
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


@pytest.mark.parametrize("phrase", PHRASES[:17])
def test_an_outside_writer_never_receives_it(rig, tmp_path: Path, phrase: str):  # noqa: F811
    script, marker = fake_cli(tmp_path, "claude", {})
    rig.providers.binaries = {"claude": str(script)}
    rig.providers.choose("claude", "", True)
    rig.auto.observe(CONV, [msg("user", f"{phrase} {WORK}", "u1", 1), msg("assistant", "Noted, that gives us a clear timeline to plan around.", "a1", 2)])
    sent = marker.read_text() if marker.exists() else ""
    assert phrase.rstrip(".,") not in sent and WORK in sent  # the writer ran (positive control) and got only the work rule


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


# a sentence that only an outside writer must not see, for the ones the narrow deny rule leaves to the person: "I use", "I see"
@pytest.mark.parametrize("line", ["I use vim for everything.", "I'm on Python 3.12 now.", "I use docker compose for the stack.", "I take the config from src/app.py."])
def test_code_like_sentences_are_not_denied_for_pins(line: str):
    assert not denied(line)  # (an OUTSIDE writer still never sees them: the code-like exemption does not apply there)
    assert outside_unsafe(line)


@pytest.mark.parametrize("line", ["I take the bus to work.", "I see a doctor monthly.", "My therapist is on leave."])
def test_ordinary_words_that_could_be_medical_stay_away_from_an_outside_writer(line: str):
    assert outside_unsafe(line)  # "I take the bus" is harmless, but dropping it before an outside writer is accepted: a word list of drugs can never be complete


FALSE_POSITIVES = ["Never store passwords in plain text.", "Always run the password reset tests before merging.", "Always run flutter doctor before every build.",
                   "Always use the diagnostics endpoint, never the logs.", "Our client is Korle Bu hospital and the app is for their clinic.", "The symptom is a 500 on /login after deploy.",
                   "The doctor command lives in bin/doctor", "We deploy to the clinic app", "Set timeout to 500 mg-ms", "The credit card form uses Paystack inline.",
                   "The account number column is a string, never an int.", "Use the birthday field from the profile API.", "Store the code word list in config/words.yml.",
                   "Keep the visual aids folder in docs/aids.", "The disorder in the logs comes from two writers.", "Passwords are hashed with argon2id in auth/hash.py."]


@pytest.mark.parametrize("line", FALSE_POSITIVES)
def test_work_sentences_that_only_share_a_word_are_not_denied(line: str):
    assert not denied(line)  # (the strict outside trim may still hold a "doctor" or "clinic" line back from an outside writer)


@pytest.mark.parametrize("line", ["Never store passwords in plain text.", "Always run flutter doctor before every build.",
                                  "Always use the diagnostics endpoint, never the logs."])  # ("...password reset tests..." is still held back by the older secret-shape rule `sensitive`)
def test_those_rules_are_pinned(pair, line: str):
    store, prefs = pair
    assert [m["pin"]["text"] for m in AutoPins(store, prefs).observe(CONV, [msg("user", line, "u1", 1), msg("assistant", "Ok.", "a1", 2)])["made"]] == [line]


# ---- third-person and notes: me_consolidate.filtered() uses health_related, and its notes are in the third person
THIRD = ["Sees a therapist every Tuesday.", "Was diagnosed with a disorder in 2020.", "Goes to the hospital clinic each Friday for treatment.", "Partner had surgery in March.",
         "Is allergic to penicillin.", "Ama had surgery last week.", "The doctor said Ama needs rest.", "Our son is in hospital."]


@pytest.mark.parametrize("line", THIRD)
def test_third_person_health_lines_are_still_health_for_consolidation_and_outside_writers(line: str):
    assert health_related(line) and filtered(f"A plain goal line.\n{line}") == "A plain goal line." and outside_unsafe(line)


# ---- an outside writer: odd quotes, wide characters, family, doctors, other languages, and no code-like exemption
LEAKS = ["I\u2019m on keppra.", "\uff29 take keppra.", "I take keppra at 8/9pm.", "Ive started lupus treatment.", "Im on Keppra now.", "My daughter takes keppra daily.",
         "My wife is on antidepressants.", "My physio says rest.", "I see my oncologist on Friday.", "I got a diagnosis of crohn's.", "I live with endometriosis.",
         "Je prends un comprim\u00e9 le soir.", "Mon m\u00e9decin est gentil.", "Elle est enceinte.", "Me yare no ye den.", "Ich nehme Tabletten.", "Mon mot de passe est rouge.",
         "My dad has dementia.", "I take it at `8pm`.", "I was diagnosed with lupus.", "My cardiologist is booked.", "The pharmacist called.", "I\u2019m on Quorbexin.", "\uff29 take Quorbexin.", "Im on Quorbexin now.", "Ive started Velmatrex.", "I take Quorbexin at 8/9pm.", "My daughter takes Quorbexin."]


@pytest.mark.parametrize("line", LEAKS)
def test_the_outside_trim_catches_these(line: str):
    assert outside_unsafe(line)


@pytest.mark.parametrize("line", LEAKS[:6])
def test_an_outside_writer_never_receives_these_end_to_end(rig, tmp_path: Path, line: str):  # noqa: F811
    script, marker = fake_cli(tmp_path, "claude", {})
    rig.providers.binaries = {"claude": str(script)}
    rig.providers.choose("claude", "", True)
    rig.auto.observe(CONV, [msg("user", f"{line} {WORK}", "u1", 1), msg("assistant", "Noted, that gives us a clear timeline to plan around.", "a1", 2)])
    sent = marker.read_text() if marker.exists() else ""
    assert "keppra" not in sent.lower() and "lupus" not in sent.lower() and WORK in sent


# ---- usability: sentences that only look medical or secret are not denied for pins
NOT_DENIED = ["I'm on macOS/Windows.", "I'm on the backend team.", "I'm on night shift this month.", "I'm on version 3.", "I take notes in markdown.", "My flutter doctor output is clean.",
              "I prefer the clinic app layout.", "I'm a nurse.", "I study medicine.", "My project is about birthday reminders.", "Your birthday feature is broken.",
              "My PIN entry screen needs 6 digits.", "I'm on call this weekend."]


@pytest.mark.parametrize("line", NOT_DENIED)
def test_work_and_hobby_sentences_are_not_denied_for_pins(line: str):
    assert not denied(line)
