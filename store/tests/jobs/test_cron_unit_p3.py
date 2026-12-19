import pytest
from chatstore.cron import parse_cron, _duration, ScheduleError, Spec


def test_parse_cron_normal():
    spec = parse_cron("30 9 * * 1-5")
    assert spec.kind == "cron"
    assert spec.minutes == frozenset({30})
    assert spec.hours == frozenset({9})
    assert spec.days == frozenset(range(1, 32))
    assert spec.days_any is True
    assert spec.months == frozenset(range(1, 13))
    assert spec.weekdays == frozenset({1, 2, 3, 4, 5})
    assert spec.weekdays_any is False


def test_parse_cron_macro():
    spec = parse_cron("@daily")
    assert spec.kind == "cron"
    assert spec.minutes == frozenset({0})
    assert spec.hours == frozenset({0})
    assert spec.days_any is True
    assert spec.weekdays_any is True


def test_parse_cron_bad_field_count():
    with pytest.raises(ScheduleError, match="five fields"):
        parse_cron("0 9 * *")


def test_parse_cron_out_of_range():
    with pytest.raises(ScheduleError, match="outside"):
        parse_cron("60 * * * *")


def test_duration_normal():
    assert _duration("30m") == 1800
    assert _duration("2h") == 7200
    assert _duration("1d") == 86400
    assert _duration("10s") == 10


def test_duration_bad_input():
    with pytest.raises(ScheduleError, match="not a length of time"):
        _duration("abc")
    with pytest.raises(ScheduleError, match="not a length of time"):
        _duration("5x")
