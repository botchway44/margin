"""Letting llama-server sleep (--sleep-idle-seconds): /slots and a completion restart its idle timer (and wake it), /metrics and /props do not.

So the store reads /slots only when something ran, and never probes a model nothing has used since it last answered.
"""

from __future__ import annotations

import urllib.error

from chatstore.model_gate import ModelGate
from chatstore.model_slots import SlotsReader


class Server:
    """What llama-server answers, and a record of what was asked."""

    def __init__(self) -> None:
        self.busy, self.done, self.asleep, self.metrics_on = 0, 10, False, True
        self.asked: list[str] = []

    def get(self, url: str) -> str:
        path = url.rsplit("/", 1)[1]
        self.asked.append(path)
        if path == "metrics":
            if not self.metrics_on:
                raise urllib.error.HTTPError(url, 501, "off", {}, None)  # type: ignore[arg-type]
            return (f"# HELP x\nllamacpp:prompt_tokens_total {self.done}\nllamacpp:tokens_predicted_total {self.done}\n"
                    f"llamacpp:n_decode_total {self.done}\nllamacpp:requests_processing {self.busy}\nllamacpp:requests_deferred 0\n")
        if path == "props":
            return '{"is_sleeping": %s}' % ("true" if self.asleep else "false")
        return '[{"is_processing": %s, "n_ctx": 100, "n_prompt_tokens": 50}]' % ("true" if self.busy else "false")


def reader(server: Server) -> SlotsReader:
    return SlotsReader("http://m", get=server.get)


def test_an_idle_model_is_asked_for_its_slots_once_then_left_alone() -> None:
    server = Server()
    slots = reader(server)
    for _ in range(5):
        found = slots.read()
    assert server.asked.count("slots") == 1
    assert found == [{"is_processing": False, "n_ctx": 100, "n_prompt_tokens": 50}]


def test_work_is_seen_while_it_runs_and_once_after_it() -> None:
    server = Server()
    slots = reader(server)
    slots.read()
    server.busy = 1
    assert slots.read()[0]["is_processing"] is True
    server.busy, server.done = 0, 20
    slots.read()
    slots.read()
    assert server.asked.count("slots") == 3


def test_a_sleeping_model_is_never_asked_for_slots() -> None:
    server = Server()
    server.asleep = True
    assert reader(server).read() is None
    assert "slots" not in server.asked


def test_a_server_without_metrics_is_read_as_before() -> None:
    server = Server()
    server.metrics_on = False
    slots = reader(server)
    slots.read()
    slots.read()
    assert server.asked.count("slots") == 2


def test_asleep_lets_real_work_start_but_is_not_probed() -> None:
    server = Server()
    server.asleep = True
    gate = ModelGate("http://m")
    gate.slots = reader(server)
    assert gate.slot_state() == "asleep"
    assert gate.is_free()
    assert not gate.health._may_probe()


def test_a_healthy_model_nothing_has_used_is_not_probed_again() -> None:
    server = Server()
    now = [1000.0]
    gate = ModelGate("http://m", clock=lambda: now[0])
    gate.slots = reader(server)
    probes: list[int] = []

    def complete() -> tuple[bool, str]:
        probes.append(1)
        server.done += 1  # the probe itself is a request: it moves the counters
        return True, ""

    gate.health._alive = lambda: None  # type: ignore[method-assign]
    gate.health._complete = complete  # type: ignore[method-assign]
    for _ in range(4):
        now[0] += 60
        assert gate.health.check()["state"] == "ok"
    assert len(probes) == 1
    server.done += 5  # a chat ran
    now[0] += 60
    gate.health.check()
    assert len(probes) == 2
