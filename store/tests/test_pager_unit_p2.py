import pytest
from chatstore.pager import encode_cursor, decode_cursor, BadCursor


def test_encode_decode_roundtrip():
    key = [42, "abc"]
    token = encode_cursor(key)
    assert decode_cursor(token) == key


def test_encode_cursor_strips_padding():
    token = encode_cursor([1])
    assert not token.endswith("=")


def test_decode_empty_list_raises():
    token = encode_cursor([])
    with pytest.raises(BadCursor):
        decode_cursor(token)


def test_decode_non_list_raises():
    import base64, json
    raw = json.dumps(123).encode()
    token = base64.urlsafe_b64encode(raw).decode().rstrip("=")
    with pytest.raises(BadCursor):
        decode_cursor(token)


def test_decode_invalid_base64_raises():
    with pytest.raises(BadCursor):
        decode_cursor("!!!not-valid!!!")
