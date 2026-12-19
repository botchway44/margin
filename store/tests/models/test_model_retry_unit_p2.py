import pytest
from chatstore.model_retry import ModelRetry


class FakeHealth:
    def __init__(self, check_results, recheck_results):
        self._check = list(check_results)
        self._recheck = list(recheck_results)

    def check(self):
        return self._check.pop(0)

    def recheck(self):
        return self._recheck.pop(0)


class FakeClock:
    def __init__(self, start=0.0):
        self.t = start

    def __call__(self):
        return self.t


def test_answer_ok_state_returns_idle_retry():
    health = FakeHealth(
        check_results=[{"state": "ok", "error": ""}],
        recheck_results=[],
    )
    clock = FakeClock()
    mr = ModelRetry(health, clock)
    result = mr.answer()
    assert result["state"] == "ok"
    assert result["retry"]["phase"] == "idle"
    assert result["retry"]["attempt"] == 0
    assert result["retry"]["of"] == 3
    assert result["retry"]["nextInSeconds"] is None


def test_answer_bad_state_starts_retrying_countdown():
    health = FakeHealth(
        check_results=[{"state": "error", "error": "timeout"}],
        recheck_results=[],
    )
    clock = FakeClock(start=100.0)
    mr = ModelRetry(health, clock)
    result = mr.answer()
    assert result["state"] == "error"
    assert result["retry"]["phase"] == "retrying"
    assert result["retry"]["attempt"] == 0
    assert result["retry"]["nextInSeconds"] == 5


def test_answer_bad_state_triggers_recheck_when_due():
    health = FakeHealth(
        check_results=[
            {"state": "error", "error": "timeout"},
            {"state": "error", "error": "timeout"},
        ],
        recheck_results=[{"state": "error", "error": "timeout"}],
    )
    clock = FakeClock(start=0.0)
    mr = ModelRetry(health, clock)
    mr.answer()
    clock.t = 5.0
    result = mr.answer()
    assert result["state"] == "error"
    assert result["retry"]["phase"] == "retrying"
    assert result["retry"]["attempt"] == 1
    assert result["retry"]["nextInSeconds"] == 15


def test_answer_loading_state_does_not_start_retry():
    health = FakeHealth(
        check_results=[{"state": "loading", "error": ""}],
        recheck_results=[],
    )
    clock = FakeClock()
    mr = ModelRetry(health, clock)
    result = mr.answer()
    assert result["state"] == "loading"
    assert result["retry"]["phase"] == "idle"
    assert result["retry"]["attempt"] == 0
    assert result["retry"]["nextInSeconds"] is None


def test_answer_bad_input_raises_key_error():
    health = FakeHealth(
        check_results=[{"not_state": "ok"}],
        recheck_results=[],
    )
    clock = FakeClock()
    mr = ModelRetry(health, clock)
    with pytest.raises(KeyError):
        mr.answer()
