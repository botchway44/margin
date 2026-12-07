"""The model's activity over time: tokens written and read per second, context use, kept and bucketed."""

from chatstore.model_activity import ModelActivity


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
    assert act.series(60) == {"points": [], "reachable": False, "window": 60.0}
