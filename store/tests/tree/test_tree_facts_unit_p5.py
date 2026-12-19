from chatstore.tree_facts import supported, verify
from chatstore.limits import NODE_QUOTE_MIN_CHARS


def test_supported_normal_overlap():
    # "the database uses postgres" -> content words (not in STOP): {"databas", "us", "postgr"}
    # "postgres is fast" -> content words: {"postgres", "fast"}
    # "us" matches "us" in quote; "databas" and "postgr" don't match -> 1/3 ≈ 0.33 < 0.6
    assert not supported("the database uses postgres", "postgres is fast")
    # "the database uses postgres" -> 1/3; "the database uses postgres for everything" -> "us" matches, "databas" matches -> 2/3 ≥ 0.6
    assert supported("the database uses postgres", "the database uses postgres for everything")


def test_supported_edge_no_content_words():
    # All words are stop words or too short for _CONTENT (needs 3+ alpha chars) -> empty set -> True
    assert supported("the is a", "hello world")


def test_supported_edge_empty_text():
    # Empty text has no content words -> True
    assert supported("", "some quote here")


def test_verify_normal():
    quote = "we decided to use postgres for the database"
    parts = [("user", quote)]
    whole = quote
    raw = {"kind": "decision", "text": "we decided to use postgres", "quote": quote}
    result = verify(raw, parts, whole)
    assert result is not None
    assert result["kind"] == "decision"
    assert result["src"] == "user"
    assert result["quote"] == quote


def test_verify_bad_input_not_dict():
    assert verify("not a dict", [], "") is None
    assert verify(None, [], "") is None
    assert verify(42, [], "") is None


def test_verify_quote_not_in_transcript():
    parts = [("user", "hello world")]
    raw = {"kind": "fact", "text": "something", "quote": "this quote is not in the transcript at all"}
    assert verify(raw, parts, "hello world") is None


def test_verify_number_invention():
    # Quote is long enough and in the transcript, but text has a number not in the quote
    quote = "we decided to use postgres for the database"
    parts = [("user", quote)]
    whole = quote
    raw = {"kind": "fact", "text": "we decided to use postgres for 48500 users", "quote": quote}
    assert verify(raw, parts, whole) is None
