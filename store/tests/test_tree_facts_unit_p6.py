import pytest
from chatstore.tree_facts import parse_reply, merge, Fact
from chatstore.limits import NODE_FACTS


def test_parse_reply_normal():
    reply = 'Sure! Here is the result: {"kind": "decision", "text": "use postgres"} hope that helps'
    result = parse_reply(reply)
    assert result == {"kind": "decision", "text": "use postgres"}


def test_parse_reply_no_json():
    assert parse_reply("I could not find any facts.") is None


def test_parse_reply_invalid_json():
    assert parse_reply("{broken json}") is None


def test_parse_reply_json_array_not_dict():
    assert parse_reply("[1, 2, 3]") is None


def test_merge_normal():
    model: list[Fact] = [
        {"kind": "decision", "text": "use postgres", "quote": "we decided to use postgres", "src": "user"},
    ]
    tools: list[Fact] = [
        {"kind": "tool", "text": "ran query", "quote": "returned 42 rows", "src": "tool"},
    ]
    users: list[Fact] = [
        {"kind": "rule", "text": "always test", "quote": "always run tests before deploy", "src": "user"},
    ]
    result = merge(model, tools, users)
    assert len(result) == 3
    assert result[0]["quote"] == "we decided to use postgres"
    assert result[1]["quote"] == "returned 42 rows"
    assert result[2]["quote"] == "always run tests before deploy"


def test_merge_deduplicates_by_quote():
    fact_a: Fact = {"kind": "decision", "text": "use postgres", "quote": "we decided to use postgres", "src": "user"}
    fact_b: Fact = {"kind": "fact", "text": "dup", "quote": "we decided to use postgres", "src": "assistant"}
    result = merge([fact_a], [fact_b], [])
    assert len(result) == 1
    assert result[0]["kind"] == "decision"


def test_merge_respects_node_facts_limit():
    model: list[Fact] = [
        {"kind": "fact", "text": f"fact {i}", "quote": f"unique quote number {i} in transcript", "src": "user"}
        for i in range(NODE_FACTS + 5)
    ]
    result = merge(model, [], [])
    assert len(result) == NODE_FACTS
