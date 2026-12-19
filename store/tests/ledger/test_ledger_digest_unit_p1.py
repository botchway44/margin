from chatstore.ledger_digest import _clip, parse_args


def test_clip_normal():
    assert _clip("hello world", 80) == "hello world"


def test_clip_collapses_whitespace():
    assert _clip("  hello   world  ", 80) == "hello world"


def test_clip_truncates_with_ellipsis():
    text = "a" * 100
    result = _clip(text, 10)
    assert len(result) <= 10
    assert result.endswith("…")
    assert result == "aaaaaaaaa…"


def test_clip_edge_empty():
    assert _clip("", 5) == ""


def test_parse_args_normal():
    assert parse_args('{"path": "/foo", "cmd": "ls"}') == {"path": "/foo", "cmd": "ls"}


def test_parse_args_bad_input():
    assert parse_args("not json") == {}
    assert parse_args("") == {}
    assert parse_args("[1,2]") == {}
