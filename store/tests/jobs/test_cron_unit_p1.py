import pytest
from chatstore.cron import ScheduleError, Spec


def test_schedule_error_is_value_error():
    err = ScheduleError("bad schedule")
    assert isinstance(err, ValueError)
    assert str(err) == "bad schedule"


def test_spec_to_json_cron():
    spec = Spec(kind="cron")
    assert spec.to_json() == {"kind": "cron"}


def test_spec_to_json_every():
    spec = Spec(kind="every", seconds=3600)
    assert spec.to_json() == {"kind": "every", "seconds": 3600}


def test_spec_to_json_at():
    spec = Spec(kind="at", at=1733569200.0)
    assert spec.to_json() == {"kind": "at", "at": 1733569200.0}


def test_spec_to_json_every_zero_seconds_edge():
    spec = Spec(kind="every", seconds=0)
    assert spec.to_json() == {"kind": "every", "seconds": 0}


def test_spec_to_json_at_zero_edge():
    spec = Spec(kind="at", at=0.0)
    assert spec.to_json() == {"kind": "at", "at": 0.0}
