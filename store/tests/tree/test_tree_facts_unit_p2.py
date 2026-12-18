from chatstore.tree_facts import sections, _cut


def test_sections_normal():
    transcript = (
        "## user\nHello, I need help\nwith my project\n"
        "## assistant\nSure, I can help\n"
        "## tool\nResult: 42 items found\n"
    )
    result = sections(transcript)
    assert result == [
        ("user", "Hello, I need help\nwith my project"),
        ("assistant", "Sure, I can help"),
        ("tool", "Result: 42 items found"),
    ]


def test_sections_call_line():
    transcript = (
        "## assistant\nLet me check\n"
        "## assistant: called search_api query=widgets\n"
        "Got 5 results\n"
        "## user\nThanks\n"
    )
    result = sections(transcript)
    assert result == [
        ("assistant", "Let me check"),
        ("call", "search_api query=widgets\nGot 5 results"),
        ("user", "Thanks"),
    ]


def test_sections_empty_transcript():
    assert sections("") == []


def test_sections_no_header():
    assert sections("just some text without headers") == []


def test_cut_short_text():
    assert _cut("hello world", 100) == "hello world"


def test_cut_long_text_breaks_at_word():
    text = "alpha beta gamma delta epsilon zeta"
    result = _cut(text, 20)
    assert len(result) <= 20
    assert result == "alpha beta gamma"


def test_cut_no_space_in_limit():
    text = "abcdefghijklmnop"
    result = _cut(text, 5)
    assert result == "abcde"


def test_cut_strips_trailing_punctuation():
    text = "one, two, three, four, five"
    result = _cut(text, 12)
    assert not result.endswith(",")
    assert not result.endswith(";")
    assert not result.endswith(":")
