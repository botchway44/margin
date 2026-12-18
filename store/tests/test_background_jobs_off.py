"""C-434 S5b: `--no-background-jobs` / MARGIN_BACKGROUND_JOBS=off. With it, the pin observer, page
summaries and tree-node upgrades never wait for an idle model or call one; the code-rule pins are unchanged. The scheduler is not covered (--no-schedule). Without it, everything is as before. Offline: fake clocks, fake writers, an in-memory store."""

import threading
import time
from collections.abc import Callable
from pathlib import Path

import pytest
from test_autopins import hit
from test_notebook_routes_moved import ask

from chatstore import sourcelog, tree_upgrade
from chatstore.chatdirs import ChatDirs
from chatstore.db import Store
from chatstore.node_writer import NodeWriter
from chatstore.notebook import Notebook
from chatstore.pin_observer import PinObserver
from chatstore.prefs import Prefs
from chatstore.server import make_server

CONV = "9ad6d2a6-aaaa-bbbb-cccc-0123456789ab"
LINE = "We are planning the Accra office move for early spring and the lease ends in April."  # 16 words, no code rule fires
RULE_LINE = "From now on answer in short bullet points because the lease ends in April."  # a code rule fires
TURN = [{"id": "u", "role": "user", "content": LINE, "timestamp": 1}, {"id": "a", "role": "assistant", "content": "Noted, that gives us a clear timeline.", "timestamp": 2}]
RULE_TURN = [{"id": "u2", "role": "user", "content": RULE_LINE, "timestamp": 1}, {"id": "a2", "role": "assistant", "content": "Ok.", "timestamp": 2}]


LOCAL = "local-small"  # a provider name that stays on this computer (providers.PROVIDERS)


class FakeClock:
    def __init__(self) -> None:
        self.now = 0.0

    def __call__(self) -> float:
        return self.now

    def sleep(self, seconds: float) -> None:
        self.now += seconds


@pytest.fixture
def logged(monkeypatch: pytest.MonkeyPatch) -> list[tuple[tuple, dict]]:
    lines: list[tuple[tuple, dict]] = []
    monkeypatch.setattr(sourcelog, "write", lambda *a, **k: lines.append((a, k)))
    return lines


def writer_must_not_be_called() -> NodeWriter | None:
    raise AssertionError("a model writer was looked up while background jobs are off")


def test_the_observer_skips_at_once_with_the_reason_and_never_touches_the_writer(logged: list) -> None:
    clock = FakeClock()
    observer = PinObserver(lambda: False, writer_must_not_be_called, sleep=clock.sleep, clock=clock, background=False)
    assert observer.propose([LINE], lambda: True) is None
    assert clock.now == 0.0  # no wait at all
    assert (("pins", "observer.skip"), {"reason": "background-off"}) in logged


def test_the_observer_with_background_on_waits_the_whole_wait_on_a_busy_model(logged: list) -> None:
    clock = FakeClock()
    observer = PinObserver(lambda: False, lambda: NodeWriter(lambda messages, instruction: "{}", LOCAL, 0), sleep=clock.sleep, clock=clock)
    assert observer.propose([LINE], lambda: True) is None
    assert clock.now >= 20.0  # PIN_OBSERVER_WAIT_SECONDS of fake time
    assert (("pins", "observer.skip"), {"reason": "busy"}) in logged


def serve(tmp_path: Path, background_jobs: bool = True, node_writer: NodeWriter | None = None, notebook_summarizer: Callable[[str], str] | None = None):
    dirs = ChatDirs.at(tmp_path / "data")
    server = make_server(Store(":memory:"), chat_dirs=dirs, notebook=Notebook(dirs), prefs=Prefs(tmp_path / "prefs.json"), tree_background=False, allowed_origins={"http://app.local"},
                         model_idle=lambda: True, node_writer=node_writer, notebook_summarizer=notebook_summarizer, background_jobs=background_jobs)  # an idle model: what would run if the switch were on
    threading.Thread(target=server.serve_forever, daemon=True).start()
    return server


def test_the_observe_route_with_background_off_is_fast_logs_the_reason_calls_no_model_and_keeps_the_rule_pins(tmp_path: Path, logged: list) -> None:
    calls: list[int] = []

    def write(messages: list[dict], instruction: str) -> str:
        calls.append(1)
        return "{}"

    server = serve(tmp_path, node_writer=NodeWriter(write, LOCAL, 0), background_jobs=False)  # an idle model that would otherwise be used
    try:
        started = time.monotonic()
        status, body = hit(server, "/api/pins/observe", {"conv": CONV, "messages": TURN})
        assert status == 200 and body["made"] == []
        assert time.monotonic() - started < 2.0 and calls == []
        assert (("pins", "observer.skip"), {"reason": "background-off"}) in logged
        status, body = hit(server, "/api/pins/observe", {"conv": CONV, "messages": RULE_TURN})
        assert status == 200 and body["made"] and all(m["pin"]["origin"] == "auto-rule" for m in body["made"])
    finally:
        server.shutdown()
        server.server_close()


TWO_TURNS = [{"id": "u1", "role": "user", "content": LINE, "timestamp": 1}, {"id": "a1", "role": "assistant", "content": "Noted.", "timestamp": 2},
             {"id": "u2", "role": "user", "content": "And the movers come in March.", "timestamp": 3}, {"id": "a2", "role": "assistant", "content": "Ok.", "timestamp": 4}]  # two pages: the first is not the latest, so it is due a summary


def test_page_summaries_are_skipped_at_once_with_background_off_and_run_with_it_on(tmp_path: Path) -> None:
    summarised: list[str] = []

    def summarizer(text: str) -> str:
        summarised.append(text)
        return "s"

    off = serve(tmp_path / "off", notebook_summarizer=summarizer, background_jobs=False)
    try:
        assert ask(off, "/api/notebook/sync", {"conv": CONV, "messages": TWO_TURNS})[0] == 200  # a page is waiting for its summary
        status, answer = ask(off, "/api/notebook/summarize", {"conv": CONV})
        assert status == 200 and answer["summarized"] == 0 and "skipped" in answer and summarised == []
    finally:
        off.shutdown()
        off.server_close()
    on = serve(tmp_path / "on", notebook_summarizer=summarizer)
    try:
        assert ask(on, "/api/notebook/sync", {"conv": CONV, "messages": TWO_TURNS})[0] == 200
        status, answer = ask(on, "/api/notebook/summarize", {"conv": CONV})
        assert status == 200 and "skipped" not in answer and answer["summarized"] == 1 and len(summarised) == 1  # the same chat, summarised: the switch is what differs
    finally:
        on.shutdown()
        on.server_close()


@pytest.mark.parametrize("background,started", [(False, False), (True, True)])
def test_tree_node_upgrades_do_not_start_with_background_off(tmp_path: Path, monkeypatch: pytest.MonkeyPatch, background: bool, started: bool) -> None:
    upgraded: list[int] = []
    monkeypatch.setattr(tree_upgrade, "pending", lambda dirs, conv: [1])
    monkeypatch.setattr(tree_upgrade, "upgrade", lambda dirs, conv, index, writer: upgraded.append(index) or True)
    fake = NodeWriter(lambda messages, instruction: "{}", LOCAL, 0)
    ChatDirs.at(tmp_path / "data").episodes(CONV).mkdir(parents=True)
    server = serve(tmp_path, node_writer=fake, background_jobs=background)
    try:
        status, body = hit(server, "/api/memory/backfill", {"conv": CONV})
        assert status == 200 and body["started"] is started and upgraded == ([1] if started else [])
    finally:
        server.shutdown()
        server.server_close()
