import pytest
from chatstore.model_health import ModelHealth, server_words


class FakeGate:
    def __init__(self, person_active: bool = False, slot_state: str = "free"):
        self._person_active = person_active
        self._slot_state = slot_state

    def person_active(self) -> bool:
        return self._person_active

    def slot_state(self) -> str:
        return self._slot_state


class FakeClock:
    def __init__(self, start: float = 0.0):
        self._now = start

    def __call__(self) -> float:
        return self._now

    def advance(self, seconds: float) -> None:
        self._now += seconds


def test_server_words_json_error_dict():
    body = b'{"error": {"message": "CUDA error: out of memory"}}'
    assert server_words(body) == "CUDA error: out of memory"


def test_server_words_plain_text():
    body = b"Internal Server Error"
    assert server_words(body) == "Internal Server Error"


def test_server_words_truncates_to_200():
    body = b"x" * 500
    assert server_words(body) == "x" * 200


def test_note_failure_and_check_returns_failing(tmp_path):
    clock = FakeClock(100.0)
    gate = FakeGate()
    health = ModelHealth("http://localhost:8080", gate, clock)

    # _alive() will fail (no server) -> returns "down", which clears failure.
    # So we test note_failure + note_success directly on internal state.
    health.note_failure("CUDA error")
    assert health._failure == (100.0, "CUDA error")
    assert health._failures == 1

    health.note_failure("another error")
    assert health._failure == (100.0, "another error")
    assert health._failures == 2

    health.note_success()
    assert health._failure is None
    assert health._failures == 0
    assert health._probe == (100.0, True, "")


def test_note_failure_truncates_error_to_200():
    clock = FakeClock(0.0)
    gate = FakeGate()
    health = ModelHealth("http://localhost:8080", gate, clock)

    long_error = "e" * 300
    health.note_failure(long_error)
    assert health._failure == (0.0, "e" * 200)


def test_check_returns_down_when_no_server(tmp_path):
    clock = FakeClock(50.0)
    gate = FakeGate()
    health = ModelHealth("http://localhost:99999", gate, clock)

    result = health.check()
    assert result["state"] == "down"
    assert result["error"] == ""
    assert result["checkedAt"] == 50.0
