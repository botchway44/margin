import pytest
from chatstore.fts import chats_matching


def test_normal_text_returns_sql_and_params():
    result = chats_matching("hello world")
    assert result is not None
    sql, params = result
    assert "id IN (SELECT conv FROM docs_fts WHERE docs_fts MATCH ? AND kind='message')" == sql
    assert len(params) == 1
    # match_query with prefix_last=True: last word gets a wildcard
    assert params[0] == '"hello" "world"*'


def test_stop_words_only_still_produces_query():
    # When all words are stop words, match_query falls back to using them all
    result = chats_matching("what did we")
    assert result is not None
    sql, params = result
    assert "id IN (SELECT conv FROM docs_fts WHERE docs_fts MATCH ? AND kind='message')" == sql
    assert len(params) == 1
    # All words are stop words, so they are kept; last one gets prefix
    assert params[0].endswith("*")


def test_empty_string_returns_none():
    result = chats_matching("")
    assert result is None


def test_only_non_word_characters_returns_none():
    result = chats_matching("... !!! ???")
    assert result is None


def test_single_word_gets_prefix():
    result = chats_matching("python")
    assert result is not None
    sql, params = result
    assert params[0] == '"python"*'


def test_duplicate_words_are_deduplicated():
    result = chats_matching("foo foo bar")
    assert result is not None
    sql, params = result
    # match_query deduplicates words preserving order, then prefixes last
    assert params[0] == '"foo" "bar"*'
