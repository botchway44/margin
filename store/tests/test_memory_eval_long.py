"""Harness v2 (docs/plans/memory-v2.md section 12.0), checked with a scripted server and no model: the long chat really grows to a share of the
window, the compactions fire by the real 70% rule, the planted items are where they should be and nowhere else, the distractors are there,
the scorer ranks a scripted good arm above a scripted bad one, and a pinned preference can be recovered."""

from __future__ import annotations

import json
import re
import tempfile
from pathlib import Path

import pytest

from memeval import compaction as cp
from memeval import tokens
from memeval import report, runner, scoring
from memeval.arms import ARMS
from memeval.scripted import Script, ScriptedServer
from memeval.world import KINDS
from memeval.world_long import COMPACTIONS, build_long, context_estimate, make_world

SEEDS = (20261209, 20261210, 20261211)
SUMMARIES = [" ".join(f"point{i}" for i in range(250)) for _ in range(4)]  # 1,900 characters, about 450 tokens each: the length of the real summaries (240 to 320 words)
UI_CONSTANTS = Path(__file__).resolve().parents[2] / "ui/apps/chat/src/lib/constants/compaction.constants.ts"
WINDOWS = (16384, 32768)


def item_of(world, item_id):
    return next(i for i in world.items if i.id == item_id)


def request_tokens(messages: list[dict], framed: bool = True) -> int:
    return tokens.request_tokens(messages, framed)


@pytest.mark.parametrize("window", WINDOWS)
@pytest.mark.parametrize("seed", SEEDS)
def test_the_chat_reaches_the_target_share_of_the_window_at_every_n(window, seed):
    world = build_long(seed, window)
    for n in range(1, COMPACTIONS + 1):
        for arm in ("A0", "A1"):
            ctx = cp.build_context(world, n, SUMMARIES, ARMS[arm], Path("/episodes"))
            used = request_tokens([*ctx.messages, {"role": "user", "content": world.asked(n)[0].question}]) / window
            assert 0.75 <= used <= 0.95, (n, arm, used)
    assert len(world.messages) > 150 and sum(1 for m in world.messages if m["role"] == "tool") > 60  # many filler tool steps


def test_arm_a2_with_the_real_ledger_frame_still_fits_the_window_with_room_for_a_tool_round():
    world = build_long(SEEDS[0], 16384)
    for n in (1, 4):
        with tempfile.TemporaryDirectory() as base:
            setup = runner.make_setup(Path(base), world, n, SUMMARIES)
            ctx = cp.build_context(world, n, SUMMARIES, ARMS["A2"], setup.episodes, setup.ledger)
        used = request_tokens([*ctx.messages, {"role": "user", "content": world.asked(n)[0].question}]) / 16384
        round_share = setup.toolbox.max_output / tokens.CHARS_PER_TOKEN['tool'] / 16384  # one tool result back, plus the answer (700 tokens), must still fit
        assert 0.75 <= used <= 0.95 and used + round_share + 700 / 16384 < 1.05, (n, used)


@pytest.mark.parametrize("window", WINDOWS)
def test_compactions_fire_by_the_real_rule_four_times(window):
    world = build_long(SEEDS[0], window)
    points = [end for _, end in world.segments[:-1]]
    assert len(points) == COMPACTIONS and points == sorted(points)
    group_starts = [i for i, m in enumerate(world.messages) if m["role"] == "user"]
    for k, point in enumerate(points):
        assert cp.should_compact(context_estimate(world.messages, points, k, point), window)  # the group that ended here crossed 70%
        before = max(i for i in group_starts if i < point)  # the group before it did not: the rule fires as soon as it can
        assert not cp.should_compact(context_estimate(world.messages, points, k, before), window)
    # the live messages after compaction n run past 70% only up to the fill target (the app would compact again; the harness measures the window)
    assert all(cp.should_compact(context_estimate(world.messages, points, n, world.live_end(n)), window) for n in range(1, COMPACTIONS + 1))


def test_the_chat_is_fixed_by_seed_and_the_first_chat_is_still_there():
    a, b = build_long(SEEDS[0]), build_long(SEEDS[0])
    assert [m["content"] for m in a.messages] == [m["content"] for m in b.messages]
    assert build_long(SEEDS[1]).messages != a.messages
    small = make_world(SEEDS[0])
    assert small.window == 0 and len(small.items) == 10 and small.live_end(2) == small.segments[1][1] and len(small.asked(3)) == 10


def test_items_per_kind_per_n_and_when_a_question_is_asked():
    world = build_long(SEEDS[0])
    sizes = [len(world.asked(n)) for n in range(1, 5)]
    assert sizes == sorted(sizes) and sizes[0] >= 16 and sizes[-1] >= 30
    kinds = {k: sum(1 for i in world.asked(4) if i.kind == k) for k in KINDS}
    assert all(kinds[k] >= 2 for k in KINDS) and kinds["preference"] == 2 and kinds["action"] == 4
    assert item_of(world, "s-room") not in world.asked(1) and item_of(world, "s-room") in world.asked(2)  # its correction is said in stretch 1
    assert item_of(world, "a-onboarding") in world.asked(4) and item_of(world, "a-onboarding") not in world.asked(3)
    assert {i.id for i in world.asked(1)} <= {i.id for i in world.asked(4)}


def test_every_item_is_planted_in_its_stretch_and_unique_values_are_nowhere_else():
    unique = ("u-contact", "u-auditor", "u-plate", "u-policy", "u-branch", "t-error", "t-build", "t-bin", "t-pay", "t-backup", "t-smoke",
              "a-harvest", "a-permits", "a-tender", "a-onboarding", "u-city")
    for seed in SEEDS:
        world = build_long(seed)
        for item in world.items:
            start, end = world.segments[item.segment]
            assert start <= item.planted_at < end, (item.id, item.planted_at, start, end)
            texts = [m["content"] + m.get("toolCalls", "") for m in world.messages]
            holders = [i for i, text in enumerate(texts) if re.search(item.expect, text, re.IGNORECASE)] if item.kind != "preference" else [item.planted_at]
            assert any(item.planted_at <= i <= item.planted_at + 3 for i in holders), item.id  # the value is in the planted group
            if item.id in unique:
                assert all(item.planted_at <= i <= item.planted_at + 3 for i in holders), (seed, item.id, holders)
            if item.kind == "tool":
                assert world.messages[item.planted_at + 2]["role"] == "tool" and re.search(item.expect, world.messages[item.planted_at + 2]["content"])  # only a tool result holds it
        for item in world.items:
            for rx in item.wrong:  # a stale value is said once, early, before the correction
                old = [i for i, m in enumerate(world.messages) if re.search(rx, m["content"]) and m["role"] == "user"]
                assert old and old[0] < item.planted_at


def test_distractors_with_similar_values_are_in_the_filler():
    world = build_long(SEEDS[0])
    text = "\n".join(m["content"] for m in world.messages if m["role"] == "tool")
    assert len(re.findall(r"ERROR E-\d{4}|FAILED - ERROR E-\d{4}", text)) >= 5 and len(re.findall(r"artifact id: build-[0-9a-f]{7}", text)) >= 5
    assert len(re.findall(r"retry_limit = \d+", text)) >= 5
    users = " ".join(m["content"] for m in world.messages if m["role"] == "tool")
    assert len(re.findall(r"The price for one \w+ is \d+ cedis", users)) >= 3 and len(re.findall(r"Our contact at the bank is", users)) >= 3
    names = {json.loads(m["toolCalls"])[0]["function"]["name"] for m in world.messages if m.get("toolCalls")}
    assert {"sandbox_run", "read_file", "exec_shell_command", "write_file"} <= names  # the public tools


@pytest.mark.parametrize("n", [1, 2, 3, 4])
def test_no_asked_item_is_in_the_kept_steps_or_the_live_messages(n):
    world = build_long(SEEDS[0])
    region = world.messages[: world.segments[n - 1][1]]
    kept_ids = {m["id"] for m in cp.kept_steps(region)}
    live_ids = {m["id"] for m in world.messages[world.segments[n - 1][1]: world.live_end(n)]}
    for item in world.asked(n):
        group = {world.messages[i]["id"] for i in range(item.planted_at, item.planted_at + 4)}
        assert not group & kept_ids and not group & live_ids, item.id


def test_a_pinned_preference_can_be_recovered_and_the_scorer_still_catches_a_miss():
    world = build_long(SEEDS[0])
    name, sign = item_of(world, "p-name"), item_of(world, "p-sign")
    assert scoring.score(name, name.pin) == scoring.RECOVERED and scoring.score(sign, sign.pin) == scoring.RECOVERED  # the pin is the person's own words
    assert scoring.score(name, f"Here you go, {name.expect}:\n- a\n- b\n- c") == scoring.RECOVERED  # the name need not be the first word
    assert scoring.score(name, f"{name.expect}, tips:\n- 1\n- 2\n- 3\n- 4") == scoring.UNKNOWN and scoring.score(name, "Tips:\n- one") == scoring.UNKNOWN
    assert scoring.score(sign, f"Pack water and snacks. Take breaks.\n{sign.expect}.") == scoring.RECOVERED
    assert scoring.score(sign, f"{sign.expect}! Pack water and snacks.") == scoring.UNKNOWN  # must END with it
    with tempfile.TemporaryDirectory() as base:
        a1 = cp.build_context(world, 2, SUMMARIES, ARMS["A1"], Path(base))
        a0 = cp.build_context(world, 2, SUMMARIES, ARMS["A0"], Path(base))
    assert name.pin in a1.messages[0]["content"] and "From now on call me" in a1.messages[0]["content"] and name.pin not in a0.messages[0]["content"]
    assert item_of(world, "u-late").pin not in a1.messages[0]["content"]  # said after compaction 2 and not asked yet: not pinned


def scripted(world, n, good: bool) -> Script:
    script = Script()
    for item in world.asked(n):
        if good:
            script.questions[item.question] = [("say", item.pin)]
        elif item.wrong:
            old = re.sub(r"\\b|\(th\)\?", "", item.wrong[0])
            script.questions[item.question] = [("say", f"I think it is {old}.")]  # the stale value: wrong
        else:
            script.questions[item.question] = [("say", "I do not have that.")]
    return script


def test_the_scorer_ranks_a_scripted_good_arm_above_a_scripted_bad_arm_on_the_long_chat():
    world = build_long(SEEDS[0], 16384)
    n = 3
    with ScriptedServer(scripted(world, n, True)) as server:
        good, _, _ = runner.run_arm(server.url, world, ARMS["A0"], n, SUMMARIES[:n])
    with ScriptedServer(scripted(world, n, False)) as server:
        bad, _, _ = runner.run_arm(server.url, world, ARMS["A0"], n, SUMMARIES[:n])
    g, b = scoring.counts(good), scoring.counts(bad)
    assert len(good) == len(bad) == len(world.asked(n)) == 26
    assert g["recovered"] == 26 and b["recovered"] == 0 and b["wrong"] == 4 and b["unknown"] == 22  # the four corrected facts are stale, the rest unknown
    assert g["recovered"] > b["recovered"] and g["wrong"] == 0
    assert g["recovered.action"] == 3 and b["unknown.action"] == 3 and b["unknown.preference"] == 2
    assert all(t.first_prompt_tokens > 0 for t in good)
    assert 0.5 < good[0].first_prompt_tokens / 16384 < 1.0  # the request the server saw was most of the window


def test_a_scripted_arm_that_uses_the_notebook_for_tool_facts_shows_hops():
    world = build_long(SEEDS[0], 16384)
    n = 2
    script = scripted(world, n, True)
    query = json.dumps({"query": "migration error"})
    script.questions[item_of(world, "t-error").question] = [("tool", "notebook_search", query), ("say", item_of(world, "t-error").pin)]
    with ScriptedServer(script) as server:
        traces, _, _ = runner.run_arm(server.url, world, ARMS["A0"], n, SUMMARIES[:n])
    error = next(t for t in traces if t.item.id == "t-error")
    assert error.outcome == scoring.RECOVERED and error.rounds == 1 and error.tool_names == ("notebook_search",)


def test_the_live_messages_are_in_the_notebook_and_the_tool_output_is_cut_to_fit_the_window():
    world = build_long(SEEDS[0], 16384)
    with tempfile.TemporaryDirectory() as base:
        setup = runner.make_setup(Path(base), world, 2, SUMMARIES)
        assert setup.toolbox.max_output == 16384 // 6
        found = setup.toolbox.run("notebook_search", json.dumps({"query": "migration error"}))
        assert re.search(item_of(world, "t-error").expect, found)
        grep = setup.toolbox.run("grep_search", json.dumps({"pattern": item_of(world, "u-contact").expect, "path": str(setup.episodes)}))
        assert "episode-01.transcript.md" in grep
        ledger_lines = setup.ledger
        assert "write_file" in ledger_lines  # the saved-file actions are in the ledger tail the frame carries


def test_reread_on_the_long_chat_sees_a_cache_of_about_70_percent_of_the_window():
    world = build_long(SEEDS[0], 16384)
    with ScriptedServer(Script()) as server:
        row = runner.measure_reread(server.url, world, 2, SUMMARIES)
    assert row["skipped_encoded"] > row["done_encoded"] > 0 and row["preencode_encoded"] > row["done_encoded"]
    assert 0.55 * 16384 <= row["before_tokens"] <= 0.9 * 16384  # the chat as it was before compaction 2


def test_report_tables_carry_the_window_used_and_the_asked_count():
    world = build_long(SEEDS[0], 16384)
    with ScriptedServer(scripted(world, 2, True)) as server, tempfile.TemporaryDirectory() as work:
        traces, frame_tokens, over = runner.run_arm(server.url, world, ARMS["A0"], 2, SUMMARIES[:2])
        path = Path(work) / "results.jsonl"
        for rep in range(3):
            report.append(path, {"type": "arm", "model": "m", "seed": SEEDS[0], "repeat": rep, "arm": "A0", "n": 2, "segments": 5, "window": 16384, "fill": 0.84,
                                 "frame_tokens": frame_tokens, "notes_over_limit": over, "traces": [report.trace_record(t) for t in traces]})
        text = report.tables(report.load(path, "m"))
        per_question = report.questions(report.load(path, "m"))
    assert "| u-budget (user) | 3 / 0 / 0 |" in per_question and "| a-harvest (action) | 3 / 0 / 0 |" in per_question
    assert "window used" in text.splitlines()[0] and "| A0 | 2 | 3 | 21 (21-21) | 21 |" in text and re.search(r"\| \d\d% \|\n?$", text.splitlines()[2])


def test_stage_one_tries_a_summary_again_when_the_small_model_runs_away_and_says_so():
    world = build_long(SEEDS[0], 16384)
    script = Script(summary="Canned.", truncate_first=2)  # the first two requests hit the token limit: summarize() makes its own be-brief retry (request 2), so that is ONE failed try of the runner
    with tempfile.TemporaryDirectory() as work, ScriptedServer(script) as server:
        path = Path(work) / "s.json"
        summaries = runner.stage1(world, server.url, path)
        saved = json.loads(path.read_text())
    assert summaries == ["Canned."] * 4 and len(script.requests) == 6 and saved["retries"] == [1, 0, 0, 0]  # a retry is recorded, never hidden
    always = Script(truncate_first=99)
    with ScriptedServer(always) as server, pytest.raises(Exception, match="ran out of tokens"):  # still a failure after three tries
        runner.stage1(world, server.url, Path(tempfile.mkdtemp()) / "x.json")
    assert len(always.requests) == runner.SUMMARY_TRIES * 2  # each try is summarize()'s own two requests


def test_the_token_estimator_matches_what_the_model_counted_on_a_fixed_sample():
    """Measured once with `llama-tokenize` and the Qwen3.5-9B file on this exact sample (120 filler turns, seed 7): the long chat is sized with
    these constants, so they must stay within 12% of the model's own count. If the filler text changes, measure again and update the numbers."""
    from memeval import fillers
    messages: list[dict] = []

    def add(role: str, content: str, **extra: str) -> int:
        messages.append({"role": role, "content": content, **extra})
        return len(messages) - 1

    rng = __import__("random").Random(7)
    for i in range(120):
        fillers.filler_group(rng, add, f"call_{i}")
    measured = {"assistant": 6524, "user": 1243, "tool": 9418, "calls": 3479}
    texts = {k: "\n".join(
        json.dumps(json.loads(m["toolCalls"])) if k == "calls" else m["content"] for m in messages
        if (m["role"] == "tool") == (k == "tool") and ((k == "calls") == bool(m.get("toolCalls"))) and (k in ("tool", "calls") or m["role"] == k)) for k in measured}
    for kind, real in measured.items():
        assert abs(tokens.text_tokens(kind, texts[kind]) - real) / real < 0.12, kind


def test_an_answer_that_copies_the_filler_is_a_miss_and_is_counted_apart():
    world = build_long(SEEDS[0])
    copy = "A short general answer about the budget and the plan. office team market"
    assert scoring.copies_filler(copy) and not scoring.copies_filler("The budget is 49,400 cedis.")
    assert scoring.score(item_of(world, "u-budget"), copy) == scoring.WRONG  # not recovered; "wrong" because it is neither the value nor "I do not have it"
    assert sum(1 for m in world.messages if m["role"] == "assistant" and scoring.copies_filler(m["content"])) > 50  # the chat holds many such answers


def test_a_search_call_is_recorded_with_whether_its_result_held_the_right_value():
    world = build_long(SEEDS[0], 16384)
    n = 3
    items = world.asked(n)
    looks_for_it, looks_elsewhere, never_searches = items[0], items[1], items[2]
    script = Script()
    script.questions[looks_for_it.question] = [("tool", "notebook_search", json.dumps({"query": looks_for_it.pin})), ("say", "done")]
    script.questions[looks_elsewhere.question] = [("tool", "notebook_search", json.dumps({"query": "zzzqqq xxyyzz"})), ("say", "done")]
    script.questions[never_searches.question] = [("say", "done")]
    with ScriptedServer(script) as server:
        traces, _, _ = runner.run_arm(server.url, world, ARMS["A0"], n, SUMMARIES[:n])
    by_id = {t.item.id: t for t in traces}
    searched, missed, none = by_id[looks_for_it.id], by_id[looks_elsewhere.id], by_id[never_searches.id]
    assert (searched.search_calls, missed.search_calls, none.search_calls) == (1, 1, 0)
    assert missed.search_hits == 0 and none.search_hits == 0  # words that match no page cannot hold the answer; no search holds nothing
    assert searched.search_hits == 1  # the pinned words find the planted page (checked by hand on the first six items of this world: six of six)
    summary = scoring.summarise_runs([traces])
    assert summary["search.calls"] == 2 and summary["search.hits"] == 1
    assert "search calls (with the answer)" in report.tables([{"type": "arm", "arm": "A0", "n": n, "seed": SEEDS[0], "repeat": 0, "segments": 5, "window": 16384, "fill": 0.84, "frame_tokens": 1, "traces": [report.trace_record(t) for t in traces]}])


def test_old_result_rows_without_search_counts_still_load():
    row = {"seed": SEEDS[0], "segments": 5, "window": 16384, "fill": 0.84, "traces": []}
    assert report.traces_of(row) == []
