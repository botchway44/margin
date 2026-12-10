import pytest
from chatstore.cron import _number, _field, ScheduleError, MONTHS, DAYS


def test_number_plain_and_named():
    assert _number("5", [], 0, 0, "test") == 5
    assert _number("jan", MONTHS, 1, 1, "month") == 1
    assert _number("dec", MONTHS, 1, 1, "month") == 12
    assert _number("mon", DAYS, 0, 0, "day-of-week") == 1
    assert _number("sun", DAYS, 0, 0, "day-of-week") == 0


def test_number_edge_case_zero_and_whitespace():
    assert _number("0", [], 0, 0, "test") == 0
    assert _number("  42  ", [], 0, 0, "test") == 42
    assert _number("  JAN  ", MONTHS, 1, 1, "month") == 1


def test_number_bad_input():
    with pytest.raises(ScheduleError):
        _number("abc", [], 0, 0, "test")
    with pytest.raises(ScheduleError):
        _number("-1", [], 0, 0, "test")
    with pytest.raises(ScheduleError):
        _number("jan", [], 0, 0, "test")  # names list is empty, so 'jan' is not valid


def test_field_wildcard():
    values, unrestricted = _field("*", 0, 59, "minute")
    assert unrestricted is True
    assert values == frozenset(range(0, 60))


def test_field_range_and_step():
    values, unrestricted = _field("1-10/3", 0, 59, "minute")
    assert unrestricted is False
    assert values == frozenset({1, 4, 7, 10})


def test_field_bad_input():
    with pytest.raises(ScheduleError):
        _field("60", 0, 59, "minute")  # out of range
    with pytest.raises(ScheduleError):
        _field("10-5", 0, 59, "minute")  # backwards range
    with pytest.raises(ScheduleError):
        _field("*/0", 0, 59, "minute")  # step must be >= 1
