from chatstore.tree_facts import source_of, user_facts


def test_source_of_finds_quote_in_user_part():
    parts = [("user", "We decided to use PostgreSQL for the database."), ("assistant", "Sounds good.")]
    result = source_of("We decided to use PostgreSQL", parts)
    assert result == "user"


def test_source_of_returns_none_when_not_found():
    parts = [("user", "Hello there."), ("assistant", "Hi!")]
    result = source_of("nonexistent quote text", parts)
    assert result is None


def test_source_of_maps_call_role_to_assistant():
    parts = [("call", "## assistant: called search_api with query=hello"), ("user", "thanks")]
    result = source_of("search_api", parts)
    assert result == "assistant"


def test_user_facts_extracts_decision_and_rule():
    parts = [("user", "We decided to use Redis for caching. From now on always validate inputs.")]
    facts = user_facts(parts)
    kinds = [f["kind"] for f in facts]
    assert "decision" in kinds
    assert "rule" in kinds
    for f in facts:
        assert f["src"] == "user"


def test_user_facts_skips_non_user_and_respects_limit():
    parts = [
        ("assistant", "We decided to use Docker."),
        ("user", "We agreed on Python 3.12. Let's use pytest for testing. We will use GitHub Actions. Going with monorepo structure. Always write tests first. Never skip CI."),
    ]
    facts = user_facts(parts, limit=3)
    assert len(facts) <= 3
    for f in facts:
        assert f["src"] == "user"


def test_user_facts_empty_parts_returns_empty():
    result = user_facts([])
    assert result == []
