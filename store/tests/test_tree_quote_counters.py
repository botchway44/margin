"""C-331 (C-318 step A): `proposed=` and `fuzzy_would_keep=` on the node.upgraded line, and the negation check on summary-tree facts.

The looser matcher (V3) is measured only: it must never change what is kept or stored, and the log holds numbers only."""

import json
import re
from pathlib import Path

import pytest

from chatstore import memory_tree, sourcelog
from chatstore.node_writer import NodeWriter
from chatstore.tree_facts import negations, norm, sections, verify_why
from chatstore.tree_fuzzy import fuzzy_would_keep
from chatstore.tree_nodes import with_model

CHAT = "## user\nThe office won’t open on Monday, we agreed. The “quarterly budget” is 1,200 cedis— confirmed today.\n## assistant\nThe API will not retry failed uploads.\n"


def check(text: str, quote: str, chat: str = CHAT):
    return verify_why({"kind": "fact", "text": text, "quote": quote}, sections(chat), norm(chat))


def ask(items: list, chat: str = CHAT):
    node = {"facts": [], "title": "t", "decisions": 0}
    drops: dict[str, int] = {}
    seen: dict[str, int] = {}
    out = with_model(node, json.dumps({"facts": items}), chat, "m", drops, seen)
    return out, drops, seen


# ---- negation: one shared implementation, a drop reason of its own

def test_a_flipped_negation_is_dropped_with_its_own_reason():
    assert check("The API will retry failed uploads", "The API will not retry failed uploads.")[1] == "negation"
    assert check("The API will not retry failed uploads", "The API will not retry failed uploads.")[1] == ""


def test_a_true_negated_fact_is_kept_and_a_claim_dropping_the_negation_word_is_not():
    fact, why = check("The API does not retry failed uploads", "The API will not retry failed uploads.")
    assert fact is not None and why == ""
    assert check("The API retries failed uploads", "The API will not retry failed uploads.")[1] == "negation"


def test_not_in_both_claim_and_quote_is_kept():
    chat = "## user\nWe do not store card numbers, and we will not start to.\n"
    fact, _ = check("We will not store card numbers", "We do not store card numbers, and we will not start to.", chat)
    assert fact is not None


def test_there_is_one_negation_implementation():
    from chatstore import me_consolidate, pins
    assert not hasattr(pins, "_negations") and not hasattr(me_consolidate, "_negations")
    assert negations("Don't send") == negations("do not send") == frozenset({"not"})


def test_the_drop_reason_appears_in_the_counts():
    out, drops, seen = ask([{"text": "The API will retry failed uploads", "quote": "The API will not retry failed uploads."}])
    assert drops == {"negation": 1} and seen["proposed"] == 1 and not any("retry" in f["text"] for f in out["facts"])


# ---- proposed and fuzzy_would_keep

def test_proposed_counts_every_item_the_model_wrote_including_bad_ones():
    _, drops, seen = ask([{"text": "The API will not retry failed uploads", "quote": "The API will not retry failed uploads."}, "junk", {"text": "x"}])
    assert seen["proposed"] == 3 and sum(drops.values()) == 2


@pytest.mark.parametrize("text,quote", [
    ("The office will not open on Monday", "the office won't open on monday, we agreed."),  # case and a straight apostrophe
    ("The quarterly budget is 1200 cedis", 'The "quarterly budget" is 1,200 cedis-- confirmed today.'),  # straight quotes, dash, plain number vs comma
    ("The quarterly budget is 1,200 cedis", "The “quarterly budget” is 1200 cedis— confirmed today."),
])
def test_typography_case_and_comma_drops_would_be_kept_by_the_looser_matcher(text, quote):
    raw = {"kind": "fact", "text": text, "quote": quote}
    assert verify_why(raw, [("user", CHAT)], norm(CHAT))[0] is None
    assert fuzzy_would_keep(raw, CHAT) is True


@pytest.mark.parametrize("text,quote", [
    ("The API will retry failed uploads", "THE API WILL NOT RETRY FAILED UPLOADS."),  # flipped negation
    ("The quarterly budget is 9,999 cedis", 'The "quarterly budget" is 1,200 cedis-- confirmed today.'),  # invented number
    ("The API will not retry uploads", "The API will not retry some of the failed uploads."),  # a dropped/reworded word: not the same words
    ("Kubernetes autoscaling is mandatory", "the api will not retry failed uploads."),  # support
    ("x", "nope this is nowhere in the chat at all"),
])
def test_the_looser_matcher_still_refuses_what_is_not_the_same_words(text, quote):
    assert fuzzy_would_keep({"kind": "fact", "text": text, "quote": quote}, CHAT) is False


def test_fuzzy_would_keep_is_counted_but_never_changes_what_is_kept():
    drop = {"text": "The office will not open on Monday", "quote": "the office won't open on monday, we agreed."}
    keep = {"text": "The API will not retry failed uploads", "quote": "The API will not retry failed uploads."}
    out, drops, seen = ask([drop, keep])
    assert seen == {"proposed": 2, "fuzzy_would_keep": 1} and drops == {"quote_not_found": 1}
    assert [f["text"] for f in out["facts"]] == [keep["text"]]
    assert all(norm(f["quote"]) in norm(CHAT) for f in out["facts"])
    plain, _, _ = ask([drop, keep])
    assert plain["facts"] == out["facts"]


# ---- the log line: numbers only

def run_upgrade(tmp_path: Path, items: list) -> str:
    from test_memory_tree import CONV, dirs_of, saved
    logs = tmp_path / "logs"
    sourcelog.configure(logs)
    try:
        saved(tmp_path)
        reply = json.dumps({"facts": items})
        memory_tree.upgrade(dirs_of(tmp_path), CONV, 1, NodeWriter(lambda m, i: reply, "m", 10_000))
    finally:
        sourcelog.configure(None)
    return (logs / "memory-tree.log").read_text()


def test_the_log_line_holds_numbers_only(tmp_path: Path):
    quote = "we decided to use postgresql instead of mongodb for the orders."  # case differs: dropped strictly, kept by V3
    items = [{"kind": "decision", "text": "SECRETCLAIM Use PostgreSQL instead of MongoDB for orders", "quote": quote},
             {"kind": "fact", "text": "SECRETCLAIM invented 77,777", "quote": "SECRETQUOTE is in no chat anywhere at all"},
             {"kind": "decision", "text": "Use PostgreSQL instead of MongoDB for the orders", "quote": "We decided to use PostgreSQL instead of MongoDB for the orders."}]
    text = run_upgrade(tmp_path, items)
    line = next(l for l in text.splitlines() if "node.upgraded" in l)
    assert "proposed=3" in line and "dropped=2" in line and "fuzzy_would_keep=" in line and "quote_not_found=2" in line
    assert "SECRET" not in text and "77,777" not in text and "postgresql" not in text.lower()
    fields = dict(re.findall(r"(\w+)=(\S+)", line))
    for key in ("proposed", "dropped", "fuzzy_would_keep", "quote_not_found", "number", "support", "negation", "two_parts", "too_short"):
        assert fields[key].isdigit()


def test_the_log_leak_check_can_see_a_quote_when_one_is_written(tmp_path: Path):
    """Positive control: the same read-back finds text when a line does carry it."""
    logs = tmp_path / "logs"
    sourcelog.configure(logs)
    try:
        sourcelog.write("memory-tree", "node.upgraded", conv="c", note="SECRETQUOTE 77,777")
    finally:
        sourcelog.configure(None)
    assert "SECRETQUOTE" in (logs / "memory-tree.log").read_text()
