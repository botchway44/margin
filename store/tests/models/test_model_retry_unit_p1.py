import pytest
from chatstore.model_retry import ModelRetry, HealthSource


class FakeHealth(HealthSource):
    """Simple HealthSource that returns queued results for check/recheck."""

    def __init__(self, check_results: list[dict], recheck_results: list[dict]) -> None:
        self._check_results = list(check_results)
        self._recheck_results = list(recheck_results)
        self._check_idx = 0
        self._recheck_idx = 0

    def check(self) -> dict:
        result = self._check_results[self._check_idx]
        self._check_idx += 1
        return result

    def recheck(self) -> dict:
        result = self._recheck_results[self._recheck_idx]
        self._recheck_idx += 1
        return result


def test_check_returns_health_dict():
    """Normal case: check() returns the underlying health dict unchanged."""
    health = FakeHealth(
        check_results=[{"state": "ok", "error": ""}],
        recheck_results=[],
    )
    mr = ModelRetry(health, clock=lambda: 0.0)
    result = mr.answer()
    assert result["state"] == "ok"
    assert result["error"] == ""
    assert result["retry"]["phase"] == "idle"


def test_recheck_recovers_model():
    """Normal case: recheck() finds model ok, resetting phase to idle."""
    health = FakeHealth(
        check_results=[
            {"state": "ok", "error": ""},
            {"state": "error", "error": "timeout"},
            {"state": "error", "error": "timeout"},
        ],
        recheck_results=[{"state": "ok", "error": ""}],
    )
    clock_time = 0.0
    mr = ModelRetry(health, clock=lambda: clock_time)

    mr.answer()  # ok -> idle
    clock_time = 10.0
    result = mr.answer()  # error -> retrying, not yet due (due at 15.0)
    assert result["retry"]["phase"] == "retrying"

    clock_time = 20.0  # now past due (15.0)
    result = mr.answer()  # recheck called, returns ok -> idle
    assert result["state"] == "ok"
    assert result["retry"]["phase"] == "idle"
    assert result["retry"]["attempt"] == 0


def test_recheck_fails_all_tries_gives_up():
    """Edge case: all 3 recheck attempts fail, phase becomes gave_up."""
    health = FakeHealth(
        check_results=[
            {"state": "ok", "error": ""},
            {"state": "error", "error": "timeout"},
            {"state": "error", "error": "timeout"},
            {"state": "error", "error": "timeout"},
            {"state": "error", "error": "timeout"},
        ],
        recheck_results=[
            {"state": "error", "error": "timeout"},
            {"state": "error", "error": "timeout"},
            {"state": "error", "error": "timeout"},
        ],
    )
    clock_time = 0.0
    mr = ModelRetry(health, clock=lambda: clock_time)

    mr.answer()  # ok -> idle

    clock_time = 10.0
    mr.answer()  # error -> retrying, due at 15.0

    clock_time = 20.0  # past due
    result = mr.answer()  # recheck 1 fails, attempt=1, due at 35.0
    assert result["retry"]["phase"] == "retrying"
    assert result["retry"]["attempt"] == 1

    clock_time = 40.0  # past due
    result = mr.answer()  # recheck 2 fails, attempt=2, due at 85.0
    assert result["retry"]["phase"] == "retrying"
    assert result["retry"]["attempt"] == 2

    clock_time = 90.0  # past due
    result = mr.answer()  # recheck 3 fails, attempt=3 -> gave_up
    assert result["retry"]["phase"] == "gave_up"
    assert result["retry"]["attempt"] == 3


def test_recheck_not_called_before_due():
    """Edge case: recheck is not invoked while the countdown hasn't elapsed."""
    health = FakeHealth(
        check_results=[
            {"state": "ok", "error": ""},
            {"state": "error", "error": "timeout"},
        ],
        recheck_results=[],  # recheck should never be called
    )
    clock_time = 0.0
    mr = ModelRetry(health, clock=lambda: clock_time)

    mr.answer()  # ok -> idle

    clock_time = 5.0
    result = mr.answer()  # error -> retrying, due at 10.0, not yet due
    assert result["retry"]["phase"] == "retrying"
    assert result["retry"]["attempt"] == 0
    assert result["retry"]["nextInSeconds"] == 5

    # recheck_results is empty; if recheck were called it would raise IndexError


def test_bad_input_missing_error_key():
    """Bad input: health dict missing 'error' key causes KeyError."""
    health = FakeHealth(
        check_results=[{"state": "error"}],  # no "error" key
        recheck_results=[],
    )
    mr = ModelRetry(health, clock=lambda: 0.0)
    with pytest.raises(KeyError):
        mr.answer()
