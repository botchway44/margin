import pytest
from chatstore.memory_files import _why_not_editable, NOTES_MD_REASON
from chatstore.limits import NOTE_READ_MAX_BYTES


def test_returns_none_when_all_ok():
    """mine=True, cut=False, valid UTF-8 → editable."""
    assert _why_not_editable(b"hello world", cut=False, mine=True, notes_md=False) is None


def test_not_mine_notes_md_returns_reason():
    """mine=False and notes_md=True → returns NOTES_MD_REASON."""
    assert _why_not_editable(b"hello", cut=False, mine=False, notes_md=True) == NOTES_MD_REASON


def test_not_mine_not_notes_md_returns_none():
    """mine=False and notes_md=False → returns None (not the notes file, no reason given)."""
    assert _why_not_editable(b"hello", cut=False, mine=False, notes_md=False) is None


def test_cut_returns_too_long_message():
    """mine=True, cut=True → message mentions the KB limit."""
    result = _why_not_editable(b"hello", cut=True, mine=True, notes_md=False)
    assert result is not None
    assert f"{NOTE_READ_MAX_BYTES // 1000} KB" in result


def test_invalid_utf8_returns_not_plain_text():
    """mine=True, cut=False, but data is not valid UTF-8 → damaged-file message."""
    bad_bytes = b"\xff\xfe\xfd"
    result = _why_not_editable(bad_bytes, cut=False, mine=True, notes_md=False)
    assert result is not None
    assert "not plain text" in result


def test_cut_takes_priority_over_bad_encoding():
    """mine=True, cut=True, and bad UTF-8 → cut message wins (checked first)."""
    bad_bytes = b"\xff\xfe\xfd"
    result = _why_not_editable(bad_bytes, cut=True, mine=True, notes_md=False)
    assert result is not None
    assert "too long to edit" in result
