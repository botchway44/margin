from chatstore.tree_facts import tool_facts, _stem
from chatstore.ledger import LedgerEntry


def test_stem_strips_known_suffixes():
    assert _stem("running") == "runn"
    assert _stem("walked") == "walk"
    assert _stem("boxes") == "box"
    assert _stem("cats") == "cat"


def test_stem_short_word_and_no_suffix():
    # "ing" stripped from "ing" would leave len 0 < 3, so no stripping
    assert _stem("ing") == "ing"
    # "ed" stripped from "bed" would leave len 1 < 3, so no stripping
    assert _stem("bed") == "bed"
    # word with no recognized suffix
    assert _stem("happy") == "happy"


def test_tool_facts_normal():
    entry: LedgerEntry = {
        "tool": "search",
        "args": "python tutorial",
        "ok": True,
        "n": 1,
        "private": False,
        "facts": ["42"],
    }
    parts = [("tool", "The result was 42 items found in the database.")]
    result = tool_facts([entry], parts)
    assert len(result) == 1
    fact = result[0]
    assert fact["kind"] == "tool"
    assert fact["src"] == "tool"
    assert "42" in fact["quote"]
    assert "search" in fact["text"]


def test_tool_facts_failed_call_gives_problem_kind():
    entry: LedgerEntry = {
        "tool": "fetch",
        "args": "url123",
        "ok": False,
        "n": 1,
        "private": False,
        "facts": ["ERR404"],
    }
    parts = [("tool", "Response: ERR404 not found on server.")]
    result = tool_facts([entry], parts)
    assert len(result) == 1
    assert result[0]["kind"] == "problem"


def test_tool_facts_skips_private_and_empty_facts():
    private_entry: LedgerEntry = {
        "tool": "secret",
        "args": "x",
        "ok": True,
        "n": 1,
        "private": True,
        "facts": ["42"],
    }
    empty_entry: LedgerEntry = {
        "tool": "noop",
        "args": "y",
        "ok": True,
        "n": 2,
        "private": False,
        "facts": [],
    }
    parts = [("tool", "42 is here.")]
    result = tool_facts([private_entry, empty_entry], parts)
    assert result == []


def test_tool_facts_quote_not_in_tool_result_skipped():
    entry: LedgerEntry = {
        "tool": "search",
        "args": "query",
        "ok": True,
        "n": 1,
        "private": False,
        "facts": ["999"],
    }
    # "999" does not appear in any tool part
    parts = [("tool", "Some other result here.")]
    result = tool_facts([entry], parts)
    assert result == []


def test_tool_facts_respects_limit():
    entries: list[LedgerEntry] = []
    for i in range(6):
        entries.append({
            "tool": f"tool{i}",
            "args": f"arg{i}",
            "ok": True,
            "n": i,
            "private": False,
            "facts": [f"val{i}"],
        })
    parts = [("tool", f"val{i}")]
    for i in range(6):
        parts.append(("tool", f"val{i}"))
    result = tool_facts(entries, parts, limit=3)
    assert len(result) == 3
