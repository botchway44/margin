"""Tests for the per-request wait recorder: what llama-server's print_timing line gives, kept 30 days, numbers only."""

from pathlib import Path

import pytest

from chatstore.model_waits import KEEP_DAYS, ModelWaits

DAY = 86400.0
NOW = 40 * DAY + 5 * 3600 + 17


class Clock:
    def __init__(self, t: float = NOW) -> None:
        self.t = t

    def __call__(self) -> float:
        return self.t


def timing(task: int, ms: float, tokens: int) -> str:
    return f"1.39.773.395 I slot print_timing: id  0 | task {task} | prompt eval time = {ms:10.2f} ms / {tokens:5d} tokens (    3.96 ms per token,   252.31 tokens per second)\n"


def make(tmp: Path, clock: Clock) -> tuple[ModelWaits, Path]:
    log = tmp / "llama-server.log"
    log.write_text("")
    return ModelWaits(log, clock=clock, path=tmp / "model-waits.log"), log


def append(log: Path, text: str) -> None:
    with open(log, "a") as f:
        f.write(text)


def test_a_known_timing_line_is_recorded_and_no_text_is_stored(tmp_path: Path) -> None:
    clock = Clock()
    waits, log = make(tmp_path, clock)
    secret = "SECRET-PROMPT-WORDS"
    append(log, f"{secret} chat text\n" + timing(12, 182.31, 46) + f"srv {secret}\n")
    waits.read_log()
    assert waits.rows == [(NOW, 46, 182.3)]
    waits.flush()
    saved = (tmp_path / "model-waits.log").read_text()
    assert saved == f"{NOW},46,182.3\n"
    assert secret not in saved


def test_only_the_prompt_eval_line_counts_and_old_lines_are_not_guessed(tmp_path: Path) -> None:
    log = tmp_path / "llama-server.log"
    log.write_text(timing(1, 500, 99))  # already there at start: no date, not recorded
    waits = ModelWaits(log, clock=Clock(), path=None)
    append(log, "0.1.1.1 I slot print_timing: id  0 | task 3 |        eval time =    303.55 ms /    18 tokens (    17.86 ms per token,    56.00 tokens per second)\n")
    append(log, timing(4, 90.0, 12))
    waits.read_log()
    assert waits.rows == [(NOW, 12, 90.0)]


def test_a_half_written_line_waits_for_its_end_and_a_replaced_log_is_followed(tmp_path: Path) -> None:
    waits, log = make(tmp_path, Clock())
    line = timing(5, 100.0, 30)
    append(log, line[:40])
    waits.read_log()
    assert waits.rows == []
    append(log, line[40:])
    waits.read_log()
    assert len(waits.rows) == 1
    log.unlink()
    log.write_text(timing(6, 200.0, 60))  # the server restarted: a new file
    waits.read_log()
    assert [r[1] for r in waits.rows] == [30, 60]
    log.write_text("short\n")  # truncated in place
    waits.read_log()
    append(log, timing(7, 5.0, 25))
    waits.read_log()
    assert [r[1] for r in waits.rows] == [30, 60, 25]


def test_history_survives_a_restart_and_30_days_is_the_limit(tmp_path: Path) -> None:
    clock = Clock()
    path = tmp_path / "model-waits.log"
    path.write_text(f"{NOW - (KEEP_DAYS + 1) * DAY},10,5.0\n{NOW - DAY},20,6.0\njunk\n{NOW - 10},30,7.0\n{NOW - 5},4")
    waits = ModelWaits(tmp_path / "none.log", clock=clock, path=path)
    assert [r[1] for r in waits.rows] == [20, 30]
    assert path.read_text() == f"{NOW - DAY},20,6.0\n{NOW - 10},30,7.0\n"


def fill(waits: ModelWaits, clock: Clock) -> None:
    # (age seconds, new tokens, wait ms)
    for age, tokens, ms in [(100, 50, 100.0), (90, 150, 300.0), (80, 1000, 1000.0), (70, 5000, 2500.0), (60, 10000, 4000.0), (50, 30000, 30000.0), (40, 100, 200.0), (30, 100, 200.0), (20, 100, 200.0), (10, 100, 200.0)]:
        waits.rows.append((clock.t - age, tokens, ms))


def test_the_numbers_for_a_window(tmp_path: Path) -> None:
    clock = Clock()
    waits, _ = make(tmp_path, clock)
    fill(waits, clock)
    out = waits.stats(window=3600)
    assert out["count"] == 10
    assert out["wait"]["slowest"] == {"ms": 30000.0, "t": clock.t - 50, "tokens": 30000, "paused": False}
    assert out["wait"]["typical"] == 250.0  # the median of the ten waits
    assert out["wait"]["slowest10"] == 6600.0  # 90th percentile, interpolated between 4000 and 30000
    speeds = [t / (ms / 1000) for _, t, ms in waits.rows if t >= 20]
    assert out["reading"]["fastest"] == 2500.0 == round(max(speeds), 1)
    assert out["reading"]["typical"] == 500.0  # the median of the ten speeds
    ids = [s["id"] for s in out["sizes"]]
    assert ids == ["under-200", "200-2k", "2k-8k", "8k-20k", "over-20k"]
    counts = {s["id"]: s["count"] for s in out["sizes"]}
    assert counts == {"under-200": 6, "200-2k": 1, "2k-8k": 1, "8k-20k": 1, "over-20k": 1}
    over = out["sizes"][4]
    assert over["slowest"]["ms"] == 30000.0


def test_the_window_and_end_pick_the_requests_and_old_ends_are_refused(tmp_path: Path) -> None:
    clock = Clock()
    waits, _ = make(tmp_path, clock)
    fill(waits, clock)
    assert waits.stats(window=45)["count"] == 4
    assert waits.stats(window=45, end=clock.t - 60)["count"] == 5  # the 45 s ending a minute ago: requests 105 to 60 s old
    status, body = waits.answer(f"window=60&end={clock.t - 40 * DAY}")
    assert status == 400 and "30 days" in body["error"]
    assert waits.answer("window=abc")[0] == 400


def test_nothing_recorded_is_a_clear_empty_answer(tmp_path: Path) -> None:
    waits, _ = make(tmp_path, Clock())
    out = waits.stats(window=600)
    assert out["count"] == 0 and out["wait"] is None and out["reading"] is None
    assert all(s["count"] == 0 for s in out["sizes"])


def test_the_route_answers_and_a_store_without_the_recorder_says_so(tmp_path: Path) -> None:
    import json
    import threading
    import urllib.error
    import urllib.request

    from chatstore.db import Store
    from chatstore.server import make_server

    log = tmp_path / "llama-server.log"
    log.write_text("")
    waits = ModelWaits(log)  # the real clock
    append(log, timing(1, 300.0, 100))
    waits.read_log()
    server = make_server(Store(str(tmp_path / "c.db")), 0, waits=waits)
    bare = make_server(Store(str(tmp_path / "d.db")), 0)
    for s in (server, bare):
        threading.Thread(target=s.serve_forever, daemon=True).start()
    try:
        with urllib.request.urlopen(f"http://127.0.0.1:{server.server_port}/api/model/waits?window=600") as r:
            body = json.load(r)
        assert body["count"] == 1 and body["wait"]["slowest"]["tokens"] == 100 and body["reading"]["fastest"] == 333.3
        with pytest.raises(urllib.error.HTTPError) as caught:
            urllib.request.urlopen(f"http://127.0.0.1:{bare.server_port}/api/model/waits")
        assert caught.value.code == 404
    finally:
        server.shutdown()
        bare.shutdown()


def test_a_paused_request_is_flagged_and_does_not_drag_the_typical_numbers(tmp_path: Path) -> None:
    clock = Clock()
    waits, _ = make(tmp_path, clock)
    fill(waits, clock)
    before = waits.stats(window=3600)
    waits.rows.append((clock.t - 5, 5000, 1_900_000.0))  # 1,900 s for 5,000 tokens: the Mac slept
    after = waits.stats(window=3600)
    assert after["count"] == 11
    assert after["wait"]["typical"] == before["wait"]["typical"] == 250.0
    assert after["wait"]["slowest10"] == before["wait"]["slowest10"]
    assert after["wait"]["slowest"] == {"ms": 1_900_000.0, "t": clock.t - 5, "tokens": 5000, "paused": True}
    assert after["wait"]["paused"] == 1 and before["wait"]["paused"] == 0
    assert after["reading"] == before["reading"]  # its 2.6 tokens a second is not a reading speed
    mid = next(s for s in after["sizes"] if s["id"] == "2k-8k")
    assert mid["count"] == 2 and mid["typical"] == 2500.0 and mid["slowest"]["paused"] is True
    waits.rows[:] = [(clock.t, 5000, 1_900_000.0)]  # only a paused request: it is still shown, never hidden
    only = waits.stats(window=60)
    assert only["wait"]["typical"] == 1_900_000.0 and only["wait"]["slowest"]["paused"] is True
