"""Tests for the wait before the first visible word of a chat send, as the chat page reports it (times and counts only, never text)."""

from pathlib import Path

from chatstore.model_first_word import FirstWords

DAY = 86400.0
NOW = 40 * DAY + 5 * 3600 + 17


class Clock:
    def __init__(self, t: float = NOW) -> None:
        self.t = t

    def __call__(self) -> float:
        return self.t


def report(kind: str = "send", new: int = 100, first: float = 1000.0, total: float = 5000.0, written: int = 200, reasoning: float | None = None) -> dict:
    body: dict = {"kind": kind, "newTokens": new, "firstWordMs": first, "totalMs": total, "written": written}
    if reasoning is not None:
        body["reasoningMs"] = reasoning
    return body


def test_a_report_is_recorded_with_numbers_only_and_survives_a_restart(tmp_path: Path) -> None:
    clock = Clock()
    path = tmp_path / "model-first-word.log"
    words = FirstWords(clock=clock, path=path)
    assert words.add({**report(), "text": "SECRET-PROMPT-WORDS", "kind": "send"}) is None
    words.flush()
    assert "SECRET" not in path.read_text() and not any(c.isalpha() for c in path.read_text().replace("send", ""))
    again = FirstWords(clock=clock, path=path)
    assert again.rows == words.rows and len(again.rows) == 1


def test_bad_reports_are_refused_with_a_sentence(tmp_path: Path) -> None:
    words = FirstWords(clock=Clock(), path=None)
    for bad in ({}, report(kind="chat about secrets"), report(first=-1), report(first=float("nan")), report(first=10**9), {**report(), "newTokens": "many"}, {**report(), "written": True}):
        assert isinstance(words.add(bad), str), bad
    assert words.rows == []


def test_the_main_numbers_count_chat_sends_only(tmp_path: Path) -> None:
    clock = Clock()
    words = FirstWords(clock=clock, path=None)
    for first in (500.0, 1000.0, 1500.0, 2000.0, 9000.0):
        assert words.add(report(first=first, new=500)) is None
        clock.t += 1
    words.add(report(kind="tool-step", first=50.0))
    words.add(report(kind="compaction", first=70000.0, new=30000))
    out = words.stats(window=3600)
    assert out["count"] == 5 and out["kinds"] == {"send": 5, "tool-step": 1, "compaction": 1}
    assert out["typical"] == 1500.0 and out["fastest"] == 500.0
    assert out["slowest10"] == 6200.0  # 90th percentile between 2000 and 9000
    assert out["slowest"]["ms"] == 9000.0 and out["slowest"]["paused"] is False


def test_thinking_before_the_first_word_is_counted_not_hidden(tmp_path: Path) -> None:
    words = FirstWords(clock=Clock(), path=None)
    words.add(report(first=4000.0, reasoning=300.0))
    words.add(report(first=1000.0))
    out = words.stats(window=60)
    assert out["thinking"] == {"count": 1, "typical": 300.0}
    assert out["typical"] == 2500.0  # the visible word, with the thinking inside it


def test_a_send_that_slept_is_flagged_and_left_out_of_typical(tmp_path: Path) -> None:
    clock = Clock()
    words = FirstWords(clock=clock, path=None)
    for first in (500.0, 1000.0, 1500.0):
        words.add(report(first=first, new=500))
    words.add(report(first=1_900_000.0, new=5000, total=1_905_000.0))
    out = words.stats(window=60)
    assert out["typical"] == 1000.0 and out["slowest"] == {"ms": 1_900_000.0, "t": clock.t, "tokens": 5000, "paused": True} and out["paused"] == 1


def test_nothing_sent_in_the_range_is_none_and_the_window_is_respected(tmp_path: Path) -> None:
    clock = Clock()
    words = FirstWords(clock=clock, path=None)
    assert words.stats(window=60)["count"] == 0 and words.stats(window=60)["typical"] is None
    words.add(report())
    clock.t += 500
    assert words.stats(window=60)["count"] == 0
    assert words.stats(window=600)["count"] == 1


def test_old_rows_are_dropped_on_load(tmp_path: Path) -> None:
    path = tmp_path / "f.log"
    path.write_text(f"{NOW - 31 * DAY},send,1,-1,1.0,2.0,3\n{NOW - 5},send,10,-1,1000.0,2000.0,30\njunk\n")
    words = FirstWords(clock=Clock(), path=path)
    assert len(words.rows) == 1
    assert path.read_text() == f"{NOW - 5},send,10,-1.0,1000.0,2000.0,30\n"


def test_the_route_takes_a_report_and_the_waits_answer_carries_the_first_word_numbers(tmp_path: Path) -> None:
    import json
    import threading
    import urllib.error
    import urllib.request

    from chatstore.db import Store
    from chatstore.model_waits import ModelWaits
    from chatstore.server import make_server

    log = tmp_path / "llama-server.log"
    log.write_text("")
    waits = ModelWaits(log, first=FirstWords(path=tmp_path / "f.log"))
    server = make_server(Store(str(tmp_path / "c.db")), 0, waits=waits)
    threading.Thread(target=server.serve_forever, daemon=True).start()
    base = f"http://127.0.0.1:{server.server_port}/api/model/waits"
    try:
        def post(body: dict) -> int:
            req = urllib.request.Request(base, json.dumps(body).encode(), {"content-type": "application/json"})
            try:
                return urllib.request.urlopen(req).status
            except urllib.error.HTTPError as error:
                return error.code

        assert post(report(first=1234.0)) == 200
        assert post(report(kind="who knows")) == 400
        with urllib.request.urlopen(base + "?window=600") as r:
            body = json.load(r)
        assert body["firstWord"]["count"] == 1 and body["firstWord"]["typical"] == 1234.0
    finally:
        server.shutdown()


def test_every_send_in_the_range_is_a_point_for_the_chart_and_paused_ones_are_marked_not_dropped() -> None:
    clock = Clock()
    words = FirstWords(clock=clock, path=None)
    words.add(report(first=1000.0, total=4000.0, written=100, new=50))
    clock.t += 10
    words.add(report(first=1_900_000.0, total=1_905_000.0, written=10, new=5000))
    clock.t += 10
    words.add(report(kind="tool-step", first=10.0))
    points = words.stats(window=600)["points"]
    assert points == [
        {"t": NOW, "ms": 1000.0, "totalMs": 4000.0, "written": 100, "tokens": 50, "paused": False},
        {"t": NOW + 10, "ms": 1_900_000.0, "totalMs": 1_905_000.0, "written": 10, "tokens": 5000, "paused": True},
    ]


def test_a_long_range_is_thinned_but_keeps_the_slowest_send() -> None:
    clock = Clock()
    words = FirstWords(clock=clock, path=None)
    for i in range(1000):
        words.add(report(first=100.0 + (50_000.0 if i == 777 else 0.0), new=100 if i != 777 else 100_000))
        clock.t += 1
    points = words.stats(window=3600)["points"]
    assert len(points) <= 401 and any(p["ms"] == 50_100.0 for p in points)
    assert [p["t"] for p in points] == sorted(p["t"] for p in points)
