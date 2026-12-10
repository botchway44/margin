from chatstore.notebook_rank import query_terms, weighted_counts


def test_query_terms_normal():
    result = query_terms("the running dogs")
    # "the" is a stop word and removed; "running" -> stem -> "runn"; "dogs" -> stem -> "dog"
    assert result == ["runn", "dog"]


def test_query_terms_all_stop_words_falls_back():
    # When every word is a stop word, the original words are kept
    result = query_terms("the is a")
    assert result == ["the", "is", "a"]


def test_query_terms_deduplicates_and_caps_at_12():
    # 15 distinct non-stop words; only first 12 after stemming/dedup are kept
    query = "alpha beta gamma delta epsilon zeta eta theta iota kappa lambda mu nu xi omicron"
    result = query_terms(query)
    assert len(result) == 12


def test_weighted_counts_normal():
    parts = [("hello world", 1.0), ("hello python", 2.0)]
    counts, length = weighted_counts(parts)
    assert counts["hello"] == 3.0
    assert counts["world"] == 1.0
    assert counts["python"] == 2.0
    # length accumulates weight for every token, not once per part
    # part 1: 2 tokens * 1.0 = 2.0; part 2: 2 tokens * 2.0 = 4.0; total = 6.0
    assert length == 6.0


def test_weighted_counts_empty_parts():
    counts, length = weighted_counts([])
    assert counts == {}
    assert length == 0.0


def test_weighted_counts_stems_tokens():
    # "running" stems to "runn", "runs" stems to "run"
    parts = [("running runs", 1.0)]
    counts, length = weighted_counts(parts)
    assert "runn" in counts
    assert "run" in counts
    # 2 tokens * 1.0 = 2.0
    assert length == 2.0
