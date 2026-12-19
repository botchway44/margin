"""The model's activity over time: tokens written and read per second, context use, kept and bucketed."""

from pathlib import Path

from chatstore.model_activity import FLUSH_EVERY, GAP_AFTER, ModelActivity


class Clock:
    def __init__(self) -> None:
        self.t = 1000.0

    def __call__(self) -> float:
        return self.t


def slot(task: int, decoded: int, processed: int, busy: bool = True) -> list[dict]:
    return [{"id_task": task, "is_processing": busy, "n_ctx": 1000, "n_prompt_tokens": 250, "n_prompt_tokens_processed": processed, "next_token": [{"n_decoded": decoded}]}]


def test_speeds_from_the_counters_and_a_new_task_counts_from_zero() -> None:
    clock = Clock()
    answers = iter([slot(1, 0, 0), slot(1, 0, 400), slot(1, 60, 400), slot(2, 20, 0), slot(2, 20, 0, busy=False)])
    act = ModelActivity("http://x", fetch=lambda url: next(answers), clock=clock)
    for _ in range(5):
        act.sample()
        clock.t += 2
    s = list(act.samples)
    assert [x[2] for x in s] == [0, 200.0, 0, 0, 0]  # read 400 prompt tokens in 2 s
    assert [x[1] for x in s] == [0, 0, 30.0, 10.0, 0]  # wrote 60 in 2 s; a new task's 20 counts from zero; idle is 0
    assert s[0][3] == 0.25


def test_buckets_keep_peaks_and_the_window() -> None:
    clock = Clock()
    act = ModelActivity("http://x", fetch=lambda url: [], clock=clock)
    for i in range(100):
        act.samples.append((clock.t + i * 2, float(i % 10), 0.0, 0.1))
    clock.t += 200
    out = act.series(200, points=10)
    assert len(out["points"]) <= 10 and max(p["wrote"] for p in out["points"]) == 9.0
    assert act.series(20)["points"][-1]["t"] <= clock.t


def test_an_unreachable_model_is_said_not_crashed() -> None:
    def boom(url: str) -> list[dict]:
        raise OSError("down")
    act = ModelActivity("http://x", fetch=boom)
    act.sample()
    assert act.series(60) == {"points": [], "gaps": [], "reachable": False, "window": 60.0}


def make(tmp: Path, clock: Clock, fetch=lambda url: slot(1, 0, 0, busy=False)) -> ModelActivity:
    return ModelActivity("http://x", fetch=fetch, clock=clock, path=tmp / "model-activity.log")


def run(act: ModelActivity, clock: Clock, n: int) -> None:
    for _ in range(n):
        act.sample()
        clock.t += 2


def test_history_survives_a_restart_and_downtime_is_a_gap(tmp_path: Path) -> None:
    clock = Clock()
    first = make(tmp_path, clock)
    run(first, clock, 20)
    first.flush()  # a clean stop
    clock.t += 600  # the store was off for ten minutes
    second = make(tmp_path, clock)
    run(second, clock, 5)
    out = second.series(700, points=1000)
    assert len(out["points"]) == 25  # the earlier samples are back
    assert [round(g["to"] - g["from"]) for g in out["gaps"]] == [602]  # one gap, and no zero samples invented inside it


def test_a_torn_last_line_and_junk_do_not_break_loading(tmp_path: Path) -> None:
    clock = Clock()
    first = make(tmp_path, clock)
    run(first, clock, FLUSH_EVERY)  # reaches the batch size, so it writes by itself
    with open(tmp_path / "model-activity.log", "a") as f:
        f.write("garbage\n1999.0,1.5,")  # junk and a half-written line
    second = make(tmp_path, clock)
    assert len(second.samples) == FLUSH_EVERY
    run(second, clock, FLUSH_EVERY)
    third = make(tmp_path, clock)
    assert len(third.samples) == 2 * FLUSH_EVERY  # the torn bytes did not swallow the next line


def test_samples_past_30_days_are_dropped_on_load_and_the_file_is_bounded(tmp_path: Path) -> None:
    clock = Clock()
    first = make(tmp_path, clock)
    run(first, clock, 10)
    first.flush()
    clock.t += 31 * 24 * 3600  # past the 30 days kept
    second = make(tmp_path, clock)
    assert len(second.samples) == 0 and second.minutes == []
    assert (tmp_path / "model-activity.log").read_text() == ""


def test_sampling_does_not_write_every_time(tmp_path: Path) -> None:
    clock = Clock()
    act = make(tmp_path, clock)
    run(act, clock, FLUSH_EVERY - 1)
    assert not (tmp_path / "model-activity.log").exists() or (tmp_path / "model-activity.log").read_text() == ""


def test_a_model_restart_keeps_history_and_shows_a_gap(tmp_path: Path) -> None:
    clock = Clock()
    up = [True]

    def fetch(url: str) -> list[dict]:
        if not up[0]:
            raise OSError("model restarting")
        return slot(1, 0, 0, busy=False)

    act = make(tmp_path, clock, fetch)
    run(act, clock, 10)
    up[0] = False
    run(act, clock, 30)  # a minute without the model
    up[0] = True
    run(act, clock, 5)
    out = act.series(200, points=1000)
    assert len(out["points"]) == 15 and len(out["gaps"]) == 1 and out["gaps"][0]["to"] - out["gaps"][0]["from"] > GAP_AFTER
    assert all(p["wrote"] == 0 for p in out["points"])


def test_a_write_failure_never_stops_sampling(tmp_path: Path) -> None:
    clock = Clock()
    act = ModelActivity("http://x", fetch=lambda url: slot(1, 0, 0), clock=clock, path=tmp_path / "no" / "such" / "dir" / "a.log")
    (tmp_path / "no").write_text("a file where a folder should be")
    run(act, clock, FLUSH_EVERY + 2)
    assert len(act.samples) == FLUSH_EVERY + 2
