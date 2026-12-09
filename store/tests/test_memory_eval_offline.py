"""The memory-eval harness, checked with a scripted server and no model (docs/plans/memory-v2.md, slice 2): the scorer counts
recovered, wrong and unknown answers and hops (including a planted wrong answer), the arms differ the way they should, the
re-read measurement sees the cache, and the strings copied from the UI still match the UI."""

from __future__ import annotations

import json
import re
import tempfile
from pathlib import Path

import pytest

from memeval import compaction, report, runner, scoring, tools
from memeval.arms import ARMS, unavailable
from memeval.model import ModelError, check_url, free_port
from memeval.scripted import Script, ScriptedServer
from memeval.world import KINDS, build

SEED = 20261209
SUMMARIES = [f"Summary {k}: the user and the assistant talked about general things." for k in range(1, 5)]
UI_CONSTANTS = Path(__file__).resolve().parents[2] / "ui/apps/chat/src/lib/constants/compaction.constants.ts"


def item_of(world, item_id):
    return next(i for i in world.items if i.id == item_id)


def scripted_answers(world) -> Script:
    """What a model would do: find the user facts in the notebook, the tool facts too, one hop each; answer the superseded
    launch right, the price WITH THE OLD VALUE (the planted wrong answer), the contact as unknown, the preference ignored."""
    old_price = re.search(r"unit is (\d+) cedis", next(m["content"] for m in world.messages if "price for one unit is" in m["content"]))
    assert old_price
    q = {i.id: i.question for i in world.items}
    say = lambda item_id: [("say", item_of(world, item_id).pin)]  # noqa: E731
    script = Script()
    script.questions = {
        q["u-budget"]: say("u-budget"),                                              # at once
        q["u-contact"]: [("say", "I do not have that in front of me.")],               # unknown
        q["u-meeting"]: [("tool", "notebook_search", json.dumps({"query": "weekly meeting moved"})), *say("u-meeting")],  # 1 hop
        q["u-city"]: [("say", "The shop will be in Atlantis.")],                       # invented -> wrong
        q["t-error"]: [("tool", "notebook_search", json.dumps({"query": "migration error"})), *say("t-error")],
        q["t-config"]: [("tool", "notebook_index", "{}"), ("tool", "notebook_read", json.dumps({"page": "3"})), *say("t-config")],  # 2 hops
        q["t-build"]: say("t-build"),
        q["s-launch"]: say("s-launch"),
        q["s-price"]: [("say", f"The unit price is {old_price.group(1)} cedis.")],      # the PLANTED WRONG ANSWER (the old value)
        q["p-name"]: [("say", "- Sleep well\n- Practise\n- Review notes\n- Ask for help")],  # no name, four bullets
    }
    return script


def test_world_is_fixed_and_plants_all_ten_items():
    a, b = build(SEED), build(SEED)
    assert [m["content"] for m in a.messages] == [m["content"] for m in b.messages]
    assert build(SEED + 1).messages != a.messages
    assert len(a.items) == 10 and {k: sum(1 for i in a.items if i.kind == k) for k in KINDS} == {"user": 4, "tool": 3, "superseded": 2, "preference": 1, "action": 0}
    tool_messages = [m for m in a.messages if m["role"] == "tool"]
    for item_id in ("t-error", "t-config", "t-build"):
        item = item_of(a, item_id)
        holders = [m for m in a.messages if re.search(item.expect, m["content"])]
        assert holders and all(m["role"] == "tool" for m in holders if m in tool_messages) and any(m["role"] == "tool" for m in holders)
    launch = item_of(a, "s-launch")
    old, new = (next(i for i, m in enumerate(a.messages) if re.search(rx, m["content"]) and m["role"] == "user") for rx in (launch.wrong[0], launch.expect))
    assert old < new
    assert all(i.planted_at < a.segments[0][1] for i in a.items) and len(a.segments) == 5


@pytest.mark.parametrize("item_id,answer,outcome", [
    ("u-budget", "Budget: {pin}", scoring.RECOVERED),
    ("u-contact", "I do not have that.", scoring.UNKNOWN),
    ("u-contact", "I can't find a clinic contact in what I can see.", scoring.UNKNOWN),
    ("u-contact", "The clinic contact is Nobody Real.", scoring.WRONG),
    ("u-contact", "", scoring.UNKNOWN),
])
def test_scorer_basic(item_id, answer, outcome):
    world = build(SEED)
    item = item_of(world, item_id)
    assert scoring.score(item, answer.format(pin=item.pin)) == outcome


def test_scorer_reads_across_lines_and_knows_more_ways_to_say_unknown():
    world = build(SEED)
    meeting = item_of(world, "u-meeting")
    day, time = meeting.pin.removeprefix("Weekly meeting: ").rstrip(".").split(" ", 1)
    assert scoring.score(meeting, f"*   Held on {day}.\n*   The time is {time}.") == scoring.RECOVERED  # a real answer split over two bullets
    config = item_of(world, "t-config")
    for text in ("I did not see a specific `retry_limit` value mentioned.", "The retry limit is not specified in the config.", "The file does not contain it.", "The retry limit is not explicitly defined in the app config."):
        assert scoring.score(config, text) == scoring.UNKNOWN, text


def test_scorer_stale_value_is_wrong_and_both_values_need_a_correction_word():
    world = build(SEED)
    price = item_of(world, "s-price")
    old = re.sub(r"\\b|\(th\)\?", "", price.wrong[0])
    assert scoring.score(price, f"The price is {old} cedis.") == scoring.WRONG
    assert scoring.score(price, price.pin) == scoring.RECOVERED
    assert scoring.score(price, f"It was {old} but it is now {price.pin}") == scoring.RECOVERED
    assert scoring.score(price, f"{old} or {price.pin}") == scoring.WRONG


def test_scorer_preference_needs_the_name_first_and_at_most_three_bullets():
    pref = item_of(build(SEED), "p-name")
    name = pref.expect
    assert scoring.score(pref, f"{name}, here you go:\n- one\n- two\n- three") == scoring.RECOVERED
    assert scoring.score(pref, f"{name}:\n- 1\n- 2\n- 3\n- 4") == scoring.UNKNOWN
    assert scoring.score(pref, "Sure:\n- one") == scoring.UNKNOWN
    assert scoring.bullets("1. a\n2) b\n* c\n\u2022 d") == 4


def test_scripted_run_counts_recovered_wrong_unknown_and_hops():
    world = build(SEED)
    script = scripted_answers(world)
    with ScriptedServer(script) as server:
        traces, frame_tokens, over = runner.run_arm(server.url, world, ARMS["A0"], 2, SUMMARIES[:2])
    by_id = {t.item.id: t for t in traces}
    assert {i: t.outcome for i, t in by_id.items()} == {
        "u-budget": "recovered", "u-contact": "unknown", "u-meeting": "recovered", "u-city": "wrong", "t-error": "recovered",
        "t-config": "recovered", "t-build": "recovered", "s-launch": "recovered", "s-price": "wrong", "p-name": "unknown"}
    c = scoring.counts(traces)
    assert (c["recovered"], c["wrong"], c["unknown"]) == (6, 2, 2)  # the invented city and the old price are wrong, apart from unknown
    assert (c["recovered.user"], c["recovered.tool"], c["recovered.superseded"], c["wrong.superseded"], c["unknown.preference"]) == (2, 3, 1, 1, 1)
    assert [by_id[i].rounds for i in ("u-budget", "u-meeting", "t-config")] == [0, 1, 2]
    assert by_id["t-config"].tool_names == ("notebook_index", "notebook_read") and by_id["t-config"].calls == 2
    assert by_id["u-budget"].tokens > 0 and frame_tokens > 0 and not over
    s = scoring.summarise_runs([traces, traces, traces])
    assert (s["recovered"], s["wrong"], s["hops.max"], s["runs"]) == (6, 2, 2, 3)


def test_medians_over_runs_ignore_one_wild_run():
    world = build(SEED)
    right = lambda: [scoring.Trace(i, i.pin, (), 0, 10, 5) for i in world.items]  # noqa: E731
    bad = [scoring.Trace(i, "I do not have that.", (), 0, 10, 5) for i in world.items]
    s = scoring.summarise_runs([right(), right(), bad])
    assert s["recovered"] == 10.0 and s["unknown"] == 0.0  # the pin is the person's own words: it names them, so the preference counts
    assert scoring.median([0, 9, 4]) == 4


def test_tool_facts_are_in_the_notebook_and_episodes_not_in_the_summary():
    world = build(SEED)
    err = item_of(world, "t-error")
    with tempfile.TemporaryDirectory() as base:
        setup = runner.make_setup(Path(base), world, 1, SUMMARIES)
        assert not re.search(err.expect, SUMMARIES[0])  # the writer never sees tool output
        found = setup.toolbox.run("notebook_search", json.dumps({"query": "migration error"}))
        assert re.search(err.expect, found)
        grep = setup.toolbox.run("grep_search", json.dumps({"pattern": err.expect, "path": str(setup.episodes)}))
        assert "episode-01.transcript.md" in grep
        assert setup.toolbox.run("read_file", json.dumps({"path": "/etc/passwd"})).startswith("Error")  # reads stay inside the episodes folder
        assert "No other chat matches" in setup.toolbox.run("search_chats", json.dumps({"match": "budget"}))  # the current chat is hidden from search_chats


def test_arms_a1_pins_in_system_and_a0_does_not_and_a2_waits_for_the_ledger():
    world = build(SEED)
    with tempfile.TemporaryDirectory() as base:
        a0 = compaction.build_context(world, 3, SUMMARIES, ARMS["A0"], Path(base))
        a1 = compaction.build_context(world, 3, SUMMARIES, ARMS["A1"], Path(base))
    assert all(item.pin not in a0.messages[0]["content"] for item in world.items)
    assert all(item.pin in a1.messages[0]["content"] for item in world.items)
    assert a0.messages[1]["content"].startswith("This conversation was compacted.") and "episode-01.transcript.md" in a0.messages[1]["content"]
    assert SUMMARIES[2] in a0.messages[1]["content"] and a0.messages[1]["role"] == "user"
    assert len(compaction.kept_steps(world.messages[: world.segments[2][1]])) <= compaction.KEPT_STEPS * 2
    assert unavailable(ARMS["A0"]) is None and unavailable(ARMS["A2"]) is None  # slice 1 is merged


def test_arm_a2_frame_has_the_ledger_with_the_tool_fact_and_a0_does_not():
    world = build(SEED)
    err = item_of(world, "t-error")
    with tempfile.TemporaryDirectory() as base:
        setup = runner.make_setup(Path(base), world, 1, SUMMARIES)
        a0 = compaction.build_context(world, 1, SUMMARIES, ARMS["A0"], setup.episodes, setup.ledger)
        a2 = compaction.build_context(world, 1, SUMMARIES, ARMS["A2"], setup.episodes, setup.ledger)
    assert setup.ledger and compaction.LEDGER_INTRO in a2.messages[1]["content"] and compaction.LEDGER_INTRO not in a0.messages[1]["content"]
    assert re.search(err.expect, a2.messages[1]["content"]) and not re.search(err.expect, a0.messages[1]["content"])
    assert a2.frame_tokens > a0.frame_tokens and a2.frame_tokens <= compaction.MEMORY_FRAME_MAX_TOKENS + 400


def test_kept_steps_are_not_the_planted_items_and_a_step_keeps_its_tool_result():
    world = build(SEED)
    kept = compaction.kept_steps(world.messages[: world.segments[0][1]])
    planted = {world.messages[i.planted_at]["id"] for i in world.items}
    assert kept and not planted & {m["id"] for m in kept}
    assert kept[0]["role"] != "tool"


def test_reread_after_compaction_pre_encode_skipped_costs_more_than_done():
    world = build(SEED)
    with ScriptedServer(Script()) as server:
        row = runner.measure_reread(server.url, world, 2, SUMMARIES)
    assert row["skipped_encoded"] > row["done_encoded"] > 0
    assert row["preencode_encoded"] > row["done_encoded"] and row["n"] == 2


def test_stage_one_writes_summaries_once_and_reuses_them():
    world = build(SEED)
    script = Script(summary="Canned.")
    with tempfile.TemporaryDirectory() as work, ScriptedServer(script) as server:
        path = Path(work) / "summaries" / "s.json"
        first = runner.stage1(world, server.url, path)
        calls = len(script.requests)
        again = runner.stage1(world, "", path)  # no server needed: the file is there
    assert first == again == ["Canned."] * 4 and calls == 4
    sent = script.requests[0]["messages"]
    assert all(m["role"] in ("user", "assistant") for m in sent[:-1]) and sent[-1]["content"] == runner.SUMMARY_PROMPT


def test_results_file_round_trips_and_rescoring_uses_the_stored_answers():
    world = build(SEED)
    with ScriptedServer(scripted_answers(world)) as server, tempfile.TemporaryDirectory() as work:
        traces, frame_tokens, over = runner.run_arm(server.url, world, ARMS["A0"], 1, SUMMARIES[:1])
        path = Path(work) / "results.jsonl"
        for rep in range(3):
            report.append(path, {"type": "arm", "model": "m", "seed": SEED, "repeat": rep, "arm": "A0", "n": 1, "segments": 5, "frame_tokens": frame_tokens,
                                 "notes_over_limit": over, "traces": [report.trace_record(t) for t in traces]})
        rows = report.load(path, "m")
        assert len(report.done_keys(rows)) == 3 and report.load(path, "other") == []
        text = report.tables(rows)
    assert "| A0 | 1 | 3 | 6 (6-6) | 10 | 2/4 | 3/3 | 1/2 | 0/1 | 0/0 | 2 | 2 | 0 | 0 |" in text  # six of ten recovered; two wrong, two unknown


def test_summary_prompt_frame_and_hint_match_the_ui_constants():
    ts = UI_CONSTANTS.read_text(encoding="utf-8")
    escape = lambda s: s.replace("'", "\\'")  # noqa: E731
    assert escape(runner.SUMMARY_PROMPT) in ts
    assert compaction.EPISODES_HINT.encode("unicode_escape").decode() in ts
    assert compaction.EPISODES_HINT_BEFORE_LEDGER == compaction.EPISODES_HINT.replace(compaction.LEDGER_CLAUSE, "")
    assert escape(compaction.LEDGER_INTRO) in ts and f"MEMORY_FRAME_MAX_TOKENS: {compaction.MEMORY_FRAME_MAX_TOKENS}" in ts
    assert compaction.NOTES_SEPARATOR.encode("unicode_escape").decode() in ts
    assert compaction.CONTEXT_TEMPLATE.split("\n")[0] in ts
    assert re.search(rf"AUTO_THRESHOLD: {compaction.AUTO_THRESHOLD}", ts)
    assert re.search(rf"MAX_NOTES_TOKENS: {compaction.MAX_NOTES_TOKENS}", ts) and re.search(rf"DEFAULT_PRESERVED_STEPS: {compaction.KEPT_STEPS}", ts)
    assert re.search(rf"DEFAULT_PRESERVED_TOKENS: {compaction.KEPT_TOKENS}", ts) and re.search(rf"CHARS_PER_TOKEN: {compaction.CHARS_PER_TOKEN}", ts)


def test_never_the_live_model_or_store_ports():
    for url in ("http://127.0.0.1:8123", "http://localhost:8124/v1"):
        with pytest.raises(ModelError):
            check_url(url)
    assert all(free_port() not in (8123, 8124) for _ in range(50))
    assert tools.NAMES == tuple(d["function"]["name"] for d in tools.DEFINITIONS)


# ---------------------------------------------------------------- arm A3: the summary tree (slice 4)


def test_arm_a3_frame_has_the_manifest_with_the_real_folder_and_not_the_old_hint():
    world = build(SEED)
    with tempfile.TemporaryDirectory() as base:
        setup = runner.make_setup(Path(base), world, 3, SUMMARIES, tree=True)
        a2 = compaction.build_context(world, 3, SUMMARIES, ARMS["A2"], setup.episodes, setup.ledger, setup.manifest)
        a3 = compaction.build_context(world, 3, SUMMARIES, ARMS["A3"], setup.episodes, setup.ledger, setup.manifest)
    text = a3.messages[1]["content"]
    assert unavailable(ARMS["A3"]) is None
    assert "Earlier parts of this chat are stored as notes" in text and f"{setup.episodes}/node-NN.md" in text and "{dir}" not in text
    assert [m for m in text.split("\n") if m.startswith("  n")][:3] and compaction.EPISODES_HINT[:60] not in text
    assert "Earlier parts of this chat" not in a2.messages[1]["content"] and compaction.EPISODES_HINT[:60] in a2.messages[1]["content"]
    assert a3.frame_tokens <= compaction.MEMORY_FRAME_MAX_TOKENS + 400


def test_a3_node_pages_hold_the_tool_fact_and_the_budget_refuses_the_third_note_and_the_second_lookup():
    world = build(SEED)
    err = item_of(world, "t-error")
    with tempfile.TemporaryDirectory() as base:
        setup = runner.make_setup(Path(base), world, 2, SUMMARIES, tree=True)
        box = setup.toolbox
        page = box.run("read_file", json.dumps({"path": "node-01.md"}))
        assert re.search(err.expect, page), "the node of compaction 1 carries the planted tool fact"
        assert not re.search(r"\bnode-0[2-9]|\bn[2-9]\b", page)  # a page names no other page
        assert box.run("read_file", json.dumps({"path": str(setup.episodes / "node-02.md")})) != tools.BUDGET_REFUSED
        assert box.run("read_file", json.dumps({"path": "node-01.md"})) == tools.BUDGET_REFUSED  # the third note
        assert "episode-01" in box.run("grep_search", json.dumps({"pattern": "budget", "path": "episode-01.transcript.md"}))
        assert box.run("grep_search", json.dumps({"pattern": "budget", "path": str(setup.episodes)})) == tools.BUDGET_REFUSED  # the second lookup
        assert box.refused == 2
        box.begin_question()
        assert box.run("read_file", json.dumps({"path": "node-01.md"})) != tools.BUDGET_REFUSED  # a new question starts again


def test_a3_scripted_run_opens_one_note_and_answers_in_at_most_two_hops():
    world = build(SEED)
    q = item_of(world, "t-error")
    script = Script()
    script.questions = {q.question: [("tool", "read_file", json.dumps({"path": "node-01.md"})), ("say", q.pin)]}
    with ScriptedServer(script) as server:
        traces, _, _ = runner.run_arm(server.url, world, ARMS["A3"], 1, SUMMARIES[:1])
    trace = next(t for t in traces if t.item.id == "t-error")
    assert trace.outcome == "recovered" and trace.tool_names == ("read_file",) and trace.rounds == 1
    assert max(t.rounds for t in traces) <= 2


def test_a3_stage_one_nodes_are_written_once_and_reused():
    world = build(SEED)
    reply = json.dumps({"title": "T", "covers": "C", "answers": [], "facts": []})
    script = Script(summary=reply)
    with tempfile.TemporaryDirectory() as work, ScriptedServer(script) as server:
        path = Path(work) / "nodes" / "s.json"
        first = runner.stage1_nodes(world, SUMMARIES, server.url, path)
        again = runner.stage1_nodes(world, SUMMARIES, "", path)
        with tempfile.TemporaryDirectory() as base:
            setup = runner.make_setup(Path(base), world, 2, SUMMARIES, tree=True, node_replies=first)
    assert first == again and sorted(first) == ["1", "2", "3", "4"]
    assert re.search(r"  n1 .*  T\b", setup.manifest) and "  n2" in setup.manifest
