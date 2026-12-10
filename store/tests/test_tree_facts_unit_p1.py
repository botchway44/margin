from chatstore.tree_facts import Fact, norm


def test_norm_collapses_whitespace():
    assert norm("  hello   world  ") == "hello world"


def test_norm_tabs_and_newlines():
    assert norm("a\tb\nc") == "a b c"


def test_norm_empty_string():
    assert norm("") == ""


def test_norm_only_whitespace():
    assert norm("   \t\n  ") == ""


def test_fact_typed_dict_fields():
    f: Fact = {"kind": "decision", "text": "we use postgres", "quote": "we use postgres", "src": "user"}
    assert f["kind"] == "decision"
    assert f["text"] == "we use postgres"
    assert f["quote"] == "we use postgres"
    assert f["src"] == "user"


def test_fact_typed_dict_all_kinds():
    for kind in ("decision", "rule", "fact", "tool", "problem"):
        f: Fact = {"kind": kind, "text": "some text", "quote": "some quote", "src": "assistant"}
        assert f["kind"] == kind
