"""Tests for chatstore.message_paging (board C-106)."""

import pytest

from chatstore.message_paging import page_before

IDS: list[str] = [f"m{i:02d}" for i in range(10)]


def test_newest_page_with_before_none() -> None:
    page, more, next_before = page_before(IDS, None, 3)
    assert page == ["m07", "m08", "m09"]
    assert more is True
    assert next_before == "m07"


def test_page_before_an_id() -> None:
    page, more, next_before = page_before(IDS, "m05", 2)
    assert page == ["m03", "m04"]
    assert more is True
    assert next_before == "m03"


def test_limit_larger_than_available() -> None:
    page, more, next_before = page_before(IDS, None, 500)
    assert page == IDS
    assert more is False
    assert next_before == "m00"


def test_before_first_id_gives_empty_page() -> None:
    page, more, next_before = page_before(IDS, "m00", 3)
    assert page == []
    assert more is False
    assert next_before is None


@pytest.mark.parametrize("limit", [1, 3, 4, 10])
def test_walking_all_pages(limit: int) -> None:
    collected: list[str] = []
    before: str | None = None
    pages: int = 0
    while True:
        page, more, next_before = page_before(IDS, before, limit)
        pages += 1
        collected.extend(reversed(page))
        if not more:
            break
        assert next_before is not None
        before = next_before
    assert pages == (len(IDS) + limit - 1) // limit
    assert list(reversed(collected)) == IDS


@pytest.mark.parametrize("limit", [0, 501])
def test_bad_limits_raise_value_error(limit: int) -> None:
    with pytest.raises(ValueError, match="bad limit"):
        page_before(IDS, None, limit)


def test_unknown_before_raises_key_error() -> None:
    with pytest.raises(KeyError):
        page_before(IDS, "nope", 3)


def test_empty_ids() -> None:
    page, more, next_before = page_before([], None, 3)
    assert page == []
    assert more is False
    assert next_before is None
