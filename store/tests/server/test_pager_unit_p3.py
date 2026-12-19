import pytest
from chatstore.pager import not_newer, paginate, BadCursor, encode_cursor


def test_not_newer_numbers():
    assert not_newer(3, 5) is True
    assert not_newer(5, 5) is True
    assert not_newer(7, 5) is False


def test_not_newer_strings():
    assert not_newer("abc", "def") is True
    assert not_newer("def", "def") is True
    assert not_newer("xyz", "abc") is False


def test_not_newer_bad_input():
    with pytest.raises(BadCursor):
        not_newer(1, "hello")
    with pytest.raises(BadCursor):
        not_newer(True, 1)


def test_paginate_no_cursor():
    rows = [{"ts": 10, "id": "a"}, {"ts": 5, "id": "b"}, {"ts": 1, "id": "c"}]
    key_fn = lambda r: [r["ts"], r["id"]]
    page, next_cursor = paginate(rows, key_fn, 2, None)
    assert page == [{"ts": 10, "id": "a"}, {"ts": 5, "id": "b"}]
    assert next_cursor is not None
    assert len(page) == 2


def test_paginate_with_cursor_row_present():
    rows = [{"ts": 10, "id": "a"}, {"ts": 5, "id": "b"}, {"ts": 1, "id": "c"}]
    key_fn = lambda r: [r["ts"], r["id"]]
    cursor = encode_cursor([10, "a"])
    page, next_cursor = paginate(rows, key_fn, 2, cursor)
    assert page == [{"ts": 5, "id": "b"}, {"ts": 1, "id": "c"}]
    assert next_cursor is None


def test_paginate_cursor_row_deleted():
    rows = [{"ts": 10, "id": "a"}, {"ts": 5, "id": "b"}, {"ts": 1, "id": "c"}]
    key_fn = lambda r: [r["ts"], r["id"]]
    cursor = encode_cursor([10, "a"])
    rows_without_a = [{"ts": 5, "id": "b"}, {"ts": 1, "id": "c"}]
    page, next_cursor = paginate(rows_without_a, key_fn, 1, cursor)
    assert page == [{"ts": 5, "id": "b"}]
    assert next_cursor is not None
