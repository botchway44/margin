import pytest
from datetime import datetime
from chatstore.cron import parse_schedule, _next_cron, Spec, ScheduleError


def test_parse_schedule_cron_normal():
    spec = parse_schedule("0 9 * * 1-5")
    assert spec.kind == "cron"
    assert spec.minutes == frozenset({0})
    assert spec.hours == frozenset({9})
    assert spec.days == frozenset(range(1, 32))
    assert spec.days_any is True
    assert spec.months == frozenset(range(1, 13))
    assert spec.weekdays == frozenset({1, 2, 3, 4, 5})
    assert spec.weekdays_any is False


def test_parse_schedule_every():
    spec = parse_schedule("every 1h")
    assert spec.kind == "every"
    assert spec.seconds == 3600


def test_parse_schedule_bad_input():
    with pytest.raises(ScheduleError):
        parse_schedule("")
    with pytest.raises(ScheduleError):
        parse_schedule(123)
    with pytest.raises(ScheduleError):
        parse_schedule("every 1s")


def test_next_cron_basic():
    spec = Spec("cron", minutes=frozenset({0}), hours=frozenset({9}),
                days=frozenset(), months=frozenset(range(1, 13)),
                weekdays=frozenset(), days_any=True, weekdays_any=True)
    after = datetime(2026, 3, 15, 8, 30, 0)
    result = _next_cron(spec, after)
    assert result == datetime(2026, 3, 15, 9, 0, 0)


def test_next_cron_edge_case():
    spec = Spec("cron", minutes=frozenset({0}), hours=frozenset({0}),
                days=frozenset(), months=frozenset(range(1, 13)),
                weekdays=frozenset(), days_any=True, weekdays_any=True)
    after = datetime(2026, 3, 15, 23, 59, 0)
    result = _next_cron(spec, after)
    assert result == datetime(2026, 3, 16, 0, 0, 0)


def test_next_cron_never_happens():
    spec = Spec("cron", minutes=frozenset({0}), hours=frozenset({12}),
                days=frozenset({31}), months=frozenset({2}),
                weekdays=frozenset(), days_any=False, weekdays_any=True)
    after = datetime(2026, 1, 1, 0, 0, 0)
    with pytest.raises(ScheduleError):
        _next_cron(spec, after)
