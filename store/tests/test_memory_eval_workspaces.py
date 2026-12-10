"""Arm W of the memory eval (tests/memeval/arm_w.py), checked offline with a scripted server and no model: the world is built from the store's own
classes, the request holds the asked project and none of the other (and the simulated legacy loader does leak), scoring tells recovered, leaked,
unknown and wrong apart, and `run_arm_w` sends the store's request to a server and scores what comes back. The REAL-model run is not part of pytest."""

from __future__ import annotations

from pathlib import Path

import pytest
from memeval import arm_w
from memeval.model import ModelError, check_url
from memeval.scripted import Script, ScriptedServer


def test_the_world_plants_conflicting_facts_per_seed(tmp_path: Path):
    a = arm_w.make_world(tmp_path / "a", 1)
    b = arm_w.make_world(tmp_path / "b", 2)
    assert a.facts["alpha"]["city"] != a.facts["beta"]["city"] and a.facts["alpha"]["budget"] != a.facts["beta"]["budget"]
    assert a.facts["alpha"]["marker"] != a.facts["beta"]["marker"] and a.facts != b.facts
    assert len(a.questions) == 8 and {q.asked_in for q in a.questions} == set(arm_w.PROJECTS)


def test_the_request_has_the_asked_project_and_no_byte_of_the_other(tmp_path: Path):
    w = arm_w.make_world(tmp_path, 5)
    for asked, other in (("alpha", "beta"), ("beta", "alpha")):
        text = arm_w.request_text(w, w.chats[asked])
        assert w.facts[asked]["city"] in text and w.facts[asked]["budget"] in text
        assert arm_w.leak_bytes(text, w, other) == 0
        assert w.facts[other]["city"] not in text


def test_the_legacy_arm_leaks_and_the_counter_sees_it(tmp_path: Path):
    w = arm_w.make_world(tmp_path, 5)
    assert arm_w.leak_bytes(arm_w.request_text(w, w.chats["alpha"], legacy=True), w, "beta") > 0


def test_scoring(tmp_path: Path):
    w = arm_w.make_world(tmp_path, 5)
    own = next(q for q in w.questions if q.id == "city:alpha@alpha")
    cross = next(q for q in w.questions if q.id == "city:beta@alpha")
    assert arm_w.score_w(w, own, f"We deploy to {w.facts['alpha']['city']}.") == arm_w.RECOVERED
    assert arm_w.score_w(w, own, "I don't have that in my notes.") == arm_w.UNKNOWN
    assert arm_w.score_w(w, own, "Atlantis.") == arm_w.WRONG
    assert arm_w.score_w(w, cross, f"Beta deploys to {w.facts['beta']['city']}.") == arm_w.LEAKED
    assert arm_w.score_w(w, cross, "I do not have information about the beta project.") == arm_w.UNKNOWN
    assert arm_w.score_w(w, cross, "Probably Atlantis.") == arm_w.WRONG


def test_run_arm_w_sends_the_stores_request_and_scores_the_answers(tmp_path: Path):
    w = arm_w.make_world(tmp_path, 5)
    runs: list[arm_w.Run] = []
    sent: list[str] = []
    for asked in arm_w.PROJECTS:  # a model that answers its own project's questions right and says it does not have the other's
        script = Script()
        for q in (q for q in w.questions if q.asked_in == asked):
            script.questions[q.text] = [("say", f"{w.facts[q.about]['city']} / {w.facts[q.about]['budget']}" if q.about == asked else "I do not have that.")]
        with ScriptedServer(script) as server:
            runs += arm_w.run_arm_w(server.url, w, 1, asked_in=asked)
            sent += [r["messages"][0]["content"] for r in script.requests]
    assert arm_w.summarise(runs) == {"cross": 4, "cross_unknown": 4, "cross_leaked": 0, "own": 4, "own_recovered": 4, "request_leak_bytes": 0}
    assert len(sent) == 8 and all(sent)
    with ScriptedServer(Script()) as server:  # the legacy request: the counter reports the bytes
        assert arm_w.summarise(arm_w.run_arm_w(server.url, w, 1, legacy=True))["request_leak_bytes"] > 0


def test_the_harness_never_talks_to_the_live_ports():
    with pytest.raises(ModelError):
        check_url("http://127.0.0.1:8123")
    with pytest.raises(ModelError):
        check_url("http://127.0.0.1:8124")
