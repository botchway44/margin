import time
from datetime import datetime

import pytest

from chatstore.cron import (
    Spec,
    ScheduleError,
    canonical,
    next_run,
    parse_schedule,
)


def test_next_run_every():
    spec = Spec("every", seconds=600)
    after = 1_000_000.0
    assert next_run(spec, after) == after + 600


def test_next_run_at_future():
    spec = Spec("at", at=2_000_000.0)
    after = 1_000_000.0
    assert next_run(spec, after) == 2_000_000.0


def test_next_run_at_past_returns_none():
    spec = Spec("at", at=500_000.0)
    after = 1_000_000.0
    assert next_run(spec, after) is None


def test_next_run_cron():
    spec = parse_schedule("0 9 * * *", now=1_700_000_000.0)
    after = 1_700_000_000.0
    result = next_run(spec, after)
    assert result is not None
    assert result > after
    dt = datetime.fromtimestamp(result)
    assert dt.hour == 9
    assert dt.minute == 0


def test_canonical_at_spec():
    when = datetime(2026, 12, 7, 9, 0, 0).timestamp()
    spec = Spec("at", at=when)
    result = canonical("in 10m", spec)
    assert result == "at 2026-12-07 09:00:00"


def test_canonical_non_at_spec():
    spec = Spec("every", seconds=600)
    result = canonical("every 10m", spec)
    assert result == "every 10m"


def test_canonical_bad_at_raises():
    spec = Spec("at", at=1e18)
    with pytest.raises(ScheduleError):
        canonical("at 2026-12-07 09:00", spec)
