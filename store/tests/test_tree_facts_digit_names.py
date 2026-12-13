"""C-319 (issue 637): a name with a digit (Q1, OAuth2, v2) is one token, not a stray number; invented numbers stay dropped."""

import pytest

from chatstore import memory_tree, sourcelog
from chatstore.node_writer import NodeWriter
from chatstore.tree_facts import norm, verify, verify_why
from chatstore.tree_nodes import with_model

BUDGET = "Also the budget is 48,500 cedis for Q1."
API = "The API runs on port 8080 and uses OAuth2 tokens."


def check(text: str, quote: str):
    whole = norm(quote + " and some more words after it.")
    return verify({"kind": "fact", "text": text, "quote": quote}, [("user", whole)], whole)


@pytest.mark.parametrize("text,quote", [
    ("The budget is 48,500 cedis for Q1", BUDGET),
    ("The API uses OAuth2 tokens", API),
    ("API on port 8080 uses OAuth2", API),
    ("The service moved to v2 of the gateway", "We said the service moved to v2 of the gateway today."),
    ("Files are stored in S3 buckets", "All the files are stored in S3 buckets for now."),
    ("Video is encoded with H264 codec", "Video is encoded with H264 codec at night."),
])
def test_names_with_a_digit_are_kept_when_the_quote_holds_the_same_token(text, quote):
    assert check(text, quote) is not None


@pytest.mark.parametrize("text,quote", [
    ("The budget is 58,500 cedis for Q1", BUDGET),  # invented number
    ("The budget is 8,500 cedis for Q1", BUDGET),  # a tail of a real number
    ("The API uses OAuth2 tokens", "The API runs on port 8080 and uses OAuth tokens."),  # name the quote does not hold
    ("The gateway version is 16 now", "The gateway version is v16 now, we said."),  # number only inside another token
    ("The budget is 16 cedis for the team", "The budget is Q16 cedis for the team, ok."),
    ("The API uses OAuth2 tokens", "The API runs on port 8080 and uses OAuth22 tokens."),  # longer token is not the same token
])
def test_invented_or_misplaced_numbers_and_names_stay_dropped(text, quote):
    assert check(text, quote) is None


def test_other_guards_still_drop():
    assert check("Kubernetes cluster autoscaling mandatory", "The budget is 48,500 cedis for Q1 team.") is None  # support under 60%
    assert check("budget", "short quote") is None  # quote under 20 chars
    whole = norm("first part of the budget is 48,500 cedis second part for Q1 here")
    two = [("user", "first part of the budget is 48,500 cedis"), ("assistant", "second part for Q1 here")]
    raw = {"text": "budget is 48,500 cedis for Q1", "quote": "budget is 48,500 cedis second part for Q1"}
    assert verify(raw, two, whole) is None


def test_reasons_are_named():
    whole = norm(BUDGET)
    parts = [("user", whole)]
    assert verify_why({"text": "x", "quote": "nope not here at all, no no"}, parts, whole)[1] == "quote_not_found"
    assert verify_why({"text": "x", "quote": "short"}, parts, whole)[1] == "too_short"
    assert verify_why({"text": "budget is 58,500 cedis", "quote": "Also the budget is 48,500 cedis"}, parts, whole)[1] == "number"
    assert verify_why({"text": "Kubernetes cluster autoscaling mandatory", "quote": "Also the budget is 48,500 cedis"}, parts, whole)[1] == "support"
    two = [("user", "Also the budget is"), ("assistant", "48,500 cedis for Q1.")]
    assert verify_why({"text": "budget 48,500 cedis", "quote": "Also the budget is 48,500 cedis"}, two, whole)[1] == "two_parts"
    assert verify_why({"text": "budget is 48,500 cedis", "quote": "Also the budget is 48,500 cedis"}, parts, whole)[1] == ""


def test_with_model_counts_drops_by_reason_without_any_text():
    node = {"facts": [], "title": "t", "decisions": 0}
    transcript = f"## user\n{BUDGET}\n"
    reply = '{"facts": [{"text": "The budget is 58,500 cedis for Q1", "quote": "Also the budget is 48,500 cedis for Q1."}, {"text": "The budget is 48,500 cedis for Q1", "quote": "Also the budget is 48,500 cedis for Q1."}]}'
    drops: dict[str, int] = {}
    out = with_model(node, reply, transcript, "m", drops)
    assert out is not None and len(out["facts"]) == 1
    assert drops == {"number": 1}


def test_the_upgrade_log_has_drop_counts_and_no_text(tmp_path):
    from test_memory_tree import CONV, dirs_of, saved
    logs = tmp_path / "logs"
    sourcelog.configure(logs)
    try:
        saved(tmp_path)
        reply = '{"facts": [{"text": "SECRETINVENTION 99,999", "quote": "SECRETQUOTE not in the chat anywhere"}]}'
        memory_tree.upgrade(dirs_of(tmp_path), CONV, 1, NodeWriter(lambda m, i: reply, "m", 10_000))
    finally:
        sourcelog.configure(None)
    text = (logs / "memory-tree.log").read_text()
    assert "node.upgraded" in text and "dropped=1" in text and "quote_not_found=1" in text and "negation=0" in text and "proposed=1" in text and "fuzzy_would_keep=0" in text
    assert "SECRET" not in text and "99,999" not in text
