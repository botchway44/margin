"""C-172: when the chat model fails, Margin re-checks it a bounded number of times (5s, 15s, 45s) and then says it is down.
The state machine runs on a fake clock and a fake health, so no model, no network and no sleeping."""

import pytest

from chatstore import sourcelog
from chatstore.model_retry import ModelRetry


class Clock:
    def __init__(self) -> None:
        self.t = 1000.0

    def __call__(self) -> float:
        return self.t


class FakeHealth:
    """check() is the cached answer a poll gets; recheck() is a fresh look (what a try uses)."""

    def __init__(self) -> None:
        self.state = "ok"
        self.error = ""
        self.rechecks = 0
        self.fresh: str | None = None  # what a fresh look finds, when it differs from the cached answer

    def _answer(self) -> dict:
        return {"state": self.state, "error": self.error, "checkedAt": 0.0}

    def check(self) -> dict:
        return self._answer()

    def recheck(self) -> dict:
        self.rechecks += 1
        return {**self._answer(), "state": self.fresh or self.state}


@pytest.fixture
def lines(monkeypatch: pytest.MonkeyPatch) -> list[tuple[str, dict]]:
    out: list[tuple[str, dict]] = []
    monkeypatch.setattr(sourcelog, "write", lambda source, event, **fields: out.append((event, {"source": source, **fields})))
    return out


def make() -> tuple[ModelRetry, FakeHealth, Clock]:
    clock, health = Clock(), FakeHealth()
    return ModelRetry(health, clock), health, clock


def test_a_healthy_model_is_idle_and_never_rechecked(lines: list) -> None:
    retry, health, clock = make()
    for _ in range(5):
        clock.t += 100
        assert retry.answer()["retry"] == {"phase": "idle", "attempt": 0, "of": 3, "nextInSeconds": None}
    assert health.rechecks == 0
    assert lines == []


def test_a_failure_starts_a_countdown_of_five_seconds(lines: list) -> None:
    retry, health, clock = make()
    health.state, health.error = "failing", "HTTP 500: Compute error."
    answer = retry.answer()
    assert answer["state"] == "failing"
    assert answer["retry"] == {"phase": "retrying", "attempt": 0, "of": 3, "nextInSeconds": 5}
    assert health.rechecks == 0  # nothing is re-checked before the 5 seconds are up
    assert [e for e, _ in lines] == ["retry.start"]


def test_tries_follow_5_15_45_and_then_it_gives_up(lines: list) -> None:
    retry, health, clock = make()
    health.state = "down"
    retry.answer()
    seen = []
    for wait in (5, 15, 45):
        clock.t += wait - 1
        before = retry.answer()["retry"]["attempt"]
        clock.t += 1
        seen.append((before, retry.answer()["retry"]))
    assert [s[0] for s in seen] == [0, 1, 2]  # one try per due time, never two at once
    assert health.rechecks == 3
    assert seen[0][1] == {"phase": "retrying", "attempt": 1, "of": 3, "nextInSeconds": 15}
    assert seen[1][1] == {"phase": "retrying", "attempt": 2, "of": 3, "nextInSeconds": 45}
    assert seen[2][1] == {"phase": "gave_up", "attempt": 3, "of": 3, "nextInSeconds": None}
    assert [e for e, _ in lines] == ["retry.start", "retry.try", "retry.try", "retry.try", "retry.gave_up"]


def test_it_never_loops_forever(lines: list) -> None:
    retry, health, clock = make()
    health.state = "failing"
    retry.answer()
    for _ in range(200):
        clock.t += 60
        retry.answer()
    assert health.rechecks == 3
    assert retry.answer()["retry"]["phase"] == "gave_up"


def test_polling_faster_than_the_backoff_does_not_make_extra_tries(lines: list) -> None:
    retry, health, clock = make()
    health.state = "failing"
    retry.answer()
    for _ in range(40):  # 40 polls, 1 second apart: only the 5 s try is due
        clock.t += 1
        retry.answer()
    assert health.rechecks == 2  # try at 5 s, try at 5+15 s
    assert retry.answer()["retry"]["attempt"] == 2


def test_each_try_is_logged_with_its_number_and_result(lines: list) -> None:
    retry, health, clock = make()
    health.state, health.error = "failing", "HTTP 500: Compute error."
    retry.answer()
    clock.t += 5
    retry.answer()
    event, fields = lines[-1]
    assert event == "retry.try"
    assert fields["source"] == "model-health"
    assert (fields["attempt"], fields["of"], fields["state"]) == (1, 3, "failing")


def test_success_resets_everything(lines: list) -> None:
    retry, health, clock = make()
    health.state = "failing"
    retry.answer()
    clock.t += 5
    retry.answer()
    health.state = "ok"
    assert retry.answer()["retry"]["phase"] == "idle"
    assert lines[-1][0] == "retry.reset"
    health.state = "failing"  # a NEW failure gets a fresh, full set of tries
    assert retry.answer()["retry"] == {"phase": "retrying", "attempt": 0, "of": 3, "nextInSeconds": 5}


def test_a_try_that_finds_the_model_working_ends_the_countdown(lines: list) -> None:
    retry, health, clock = make()
    health.state = "failing"
    retry.answer()
    clock.t += 5
    health.fresh = "ok"
    answer = retry.answer()
    assert answer["retry"]["phase"] == "idle"
    assert [e for e, _ in lines][-2:] == ["retry.try", "retry.reset"]


def test_loading_does_not_use_up_a_try(lines: list) -> None:
    retry, health, clock = make()
    health.state = "failing"
    retry.answer()
    health.state = "loading"  # a restart is loading the model
    for _ in range(10):
        clock.t += 30
        assert retry.answer()["retry"]["attempt"] == 0
    assert health.rechecks == 0


def test_giving_up_is_final_until_the_model_answers(lines: list) -> None:
    """A restart that loads and fails again must not start a new round of restarts: only a real answer clears it."""
    retry, health, clock = make()
    health.state = "down"
    retry.answer()
    for wait in (5, 15, 45):
        clock.t += wait
        retry.answer()
    assert retry.answer()["retry"]["phase"] == "gave_up"
    health.state = "loading"
    assert retry.answer()["retry"]["phase"] == "gave_up"
    health.state = "failing"
    clock.t += 1000
    assert retry.answer()["retry"]["phase"] == "gave_up"
    assert health.rechecks == 3
    health.state = "ok"
    assert retry.answer()["retry"]["phase"] == "idle"
    health.state = "failing"
    assert retry.answer()["retry"]["phase"] == "retrying"


def test_the_route_carries_retry(lines: list) -> None:
    import json
    import threading
    import urllib.request

    from chatstore.db import Store
    from chatstore.model_gate import ModelGate
    from chatstore.server import make_server

    gate = ModelGate("http://127.0.0.1:9")  # nothing there: down
    server = make_server(Store(":memory:"), 0, gate=gate)
    threading.Thread(target=server.serve_forever, daemon=True).start()
    try:
        with urllib.request.urlopen(f"http://127.0.0.1:{server.server_port}/api/model/health", timeout=5) as response:
            answer = json.load(response)
        assert answer["state"] == "down"
        assert answer["retry"]["phase"] == "retrying"
        assert answer["retry"]["of"] == 3
    finally:
        server.shutdown()
