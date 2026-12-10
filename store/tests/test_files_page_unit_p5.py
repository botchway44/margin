import pytest
from chatstore.files_page import _text


def test_text_plain_utf8():
    """Normal case: valid UTF-8 bytes, not cut."""
    data = "hello, world!".encode("utf-8")
    text, binary = _text(data, False)
    assert text == "hello, world!"
    assert binary is False


def test_text_multibyte_utf8():
    """Normal case: multi-byte UTF-8 characters."""
    data = "café".encode("utf-8")
    text, binary = _text(data, False)
    assert text == "café"
    assert binary is False


def test_text_null_byte_is_binary():
    """Edge case: valid UTF-8 but contains a null byte → binary."""
    data = b"abc\x00def"
    text, binary = _text(data, False)
    assert text == ""
    assert binary is True


def test_text_cut_drops_up_to_three_trailing_bytes():
    """Edge case: cut=True, last 3 bytes are an incomplete multi-byte char;
    dropping them yields valid UTF-8."""
    # 'é' is 2 bytes (0xC3 0xA9); we append one extra byte to simulate a cut
    data = "café".encode("utf-8") + b"\xc3"
    text, binary = _text(data, True)
    assert text == "café"
    assert binary is False


def test_text_not_cut_incomplete_char_is_binary():
    """Bad input: cut=False with an incomplete multi-byte sequence → binary."""
    data = "café".encode("utf-8") + b"\xc3"
    text, binary = _text(data, False)
    assert text == ""
    assert binary is True


def test_text_empty_bytes():
    """Edge case: empty bytes."""
    text, binary = _text(b"", False)
    assert text == ""
    assert binary is False
