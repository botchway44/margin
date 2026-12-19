"""C-237: the activity chart keeps 30 days (a day raw, older days as one row a minute) and can end on a past day."""

import math
from pathlib import Path

import pytest

from chatstore.model_activity import KEEP_DAYS, MAX_WINDOW, ModelActivity, check_end

DAY = 86400.0
NOW = 40 * DAY + 3600.0 * 5 + 17  # an arbitrary "now", not on a minute boundary


class Clock:
    def __init__(self, t: float = NOW) -> None:
        self.t = t

    def __call__(self) -> float:
        return self.t


def make(tmp: Path, clock: Clock) -> ModelActivity:
    return ModelActivity("http://x", fetch=lambda url: [], clock=clock, path=tmp / "model-activity.log")


def add(act: ModelActivity, t: float, wrote: float = 1.0, read: float = 0.0, context: float = 0.1) -> None:
    act.samples.append((t, wrote, read, context))


def test_samples_older_than_a_day_become_one_row_a_minute_with_max_and_mean(tmp_path: Path) -> None:
    clock = Clock()
    act = make(tmp_path, clock)
    base = math.floor((clock.t - DAY - 3 * 3600) / 60) * 60  # a minute three hours past the raw day
    for i, (w, r, c) in enumerate([(2.0, 5.0, 0.2), (9.0, 1.0, 0.4), (4.0, 7.0, 0.6)]):
        add(act, base + 10 * i + 1, w, r, c)
    add(act, clock.t - 100, 3.0)  # a recent one stays raw
    act.compact()
    assert len(act.samples) == 1  # the recent sample is untouched
    assert len(act.minutes) == 1
    t, w, r, c = act.minutes[0]
    assert t == base and w == 9.0 and r == 7.0 and c == pytest.approx(0.4)
    lines = (tmp_path / "model-activity.log").read_text().splitlines()
    assert len(lines) == 2 and lines[0].split(",")[0] == str(float(base))  # the minute row first, same 4-field format


def test_a_minute_with_no_samples_stays_absent_and_the_gap_shows(tmp_path: Path) -> None:
    clock = Clock()
    act = make(tmp_path, clock)
    base = math.floor((clock.t - DAY - 3 * 3600) / 60) * 60
    add(act, base + 5)
    add(act, base + 65)
    add(act, base + 6 * 60 + 5)  # four empty minutes between
    act.compact()
    assert [m[0] for m in act.minutes] == [base, base + 60, base + 360]
    out = act.series(DAY, points=1000, end=base + 600)
    assert len(out["gaps"]) >= 1
    assert any(g["from"] <= base + 120 and g["to"] >= base + 360 for g in out["gaps"])


def test_a_saved_file_with_minute_rows_loads_again_unchanged(tmp_path: Path) -> None:
    clock = Clock()
    first = make(tmp_path, clock)
    base = math.floor((clock.t - 5 * DAY) / 60) * 60
    for i in range(3):
        add(first, base + 60 * i + 2, wrote=float(i + 1))
    add(first, clock.t - 50)
    first.compact()
    text = (tmp_path / "model-activity.log").read_text()
    second = make(tmp_path, clock)
    assert [m[1] for m in second.minutes] == [1.0, 2.0, 3.0] and len(second.samples) == 1
    assert (tmp_path / "model-activity.log").read_text() == text  # collapsing is idempotent


def test_an_old_24_hour_file_still_loads(tmp_path: Path) -> None:
    clock = Clock()
    rows = [(clock.t - 20 * 3600 + 2 * i, 1.0, 0.0, 0.1) for i in range(100)] + [(clock.t - DAY - 7200 + 2 * i, 2.0, 0.0, 0.1) for i in range(0)]
    (tmp_path / "model-activity.log").write_text("".join(f"{t},{w},{r},{c}\n" for t, w, r, c in sorted(rows)))
    act = make(tmp_path, clock)
    assert len(act.samples) == 100 and act.minutes == []


def test_a_file_with_a_torn_line_among_minute_rows_still_loads(tmp_path: Path) -> None:
    clock = Clock()
    base = math.floor((clock.t - 3 * DAY) / 60) * 60
    (tmp_path / "model-activity.log").write_text(f"{float(base)},3.0,1.0,0.5\njunk\n{float(base + 60)},4.0,1.0,0.5\n{clock.t - 10},1.0,0.0,0.1\n{clock.t - 5},1.5,")
    act = make(tmp_path, clock)
    assert len(act.minutes) == 2 and len(act.samples) == 1


def test_rows_older_than_30_days_are_dropped(tmp_path: Path) -> None:
    clock = Clock()
    (tmp_path / "model-activity.log").write_text(f"{clock.t - (KEEP_DAYS + 1) * DAY},1.0,0.0,0.1\n{clock.t - 29 * DAY},2.0,0.0,0.1\n")
    act = make(tmp_path, clock)
    assert [m[1] for m in act.minutes] == [2.0]


def test_memory_stays_bounded_over_30_days(tmp_path: Path) -> None:
    clock = Clock()
    act = make(tmp_path, clock)
    start = math.floor((clock.t - 29.5 * DAY) / 60) * 60
    t = start
    while t < clock.t - 10:
        add(act, t)
        t += 30  # a sparse 30 days: the real rate is one every 2 s
    act.compact()
    assert len(act.samples) < DAY / 30 + 5 and len(act.minutes) < 30 * 1440 + 5


def test_a_past_day_window_ends_at_end_and_includes_old_minute_rows(tmp_path: Path) -> None:
    clock = Clock()
    act = make(tmp_path, clock)
    day_start = math.floor((clock.t - 3 * DAY) / DAY) * DAY
    for m in range(0, 600, 5):
        add(act, day_start + 3600 + m * 60 + 1, wrote=float(m))
    add(act, clock.t - 10)
    act.compact()
    out = act.series(DAY, points=400, end=day_start + DAY)
    assert out["end"] == day_start + DAY and out["points"] and all(day_start <= p["t"] <= day_start + DAY for p in out["points"])
    assert max(p["wrote"] for p in out["points"]) == 595.0


def test_gaps_for_a_past_day_include_the_start_and_the_end_where_nothing_was_recorded(tmp_path: Path) -> None:
    clock = Clock()
    act = make(tmp_path, clock)
    day_start = math.floor((clock.t - 2 * DAY) / DAY) * DAY
    for i in range(30):
        add(act, day_start + 10 * 3600 + 2 * i)
    out = act.series(DAY, points=400, end=day_start + DAY)
    spans = [(g["from"], g["to"]) for g in out["gaps"]]
    assert spans[0] == (day_start, day_start + 10 * 3600 + 0.0)  # nothing from midnight to the first sample
    assert spans[-1][1] == day_start + DAY and spans[-1][0] == day_start + 10 * 3600 + 58


def test_a_past_day_with_no_recording_is_one_whole_gap(tmp_path: Path) -> None:
    clock = Clock()
    act = make(tmp_path, clock)
    out = act.series(DAY, points=400, end=clock.t - 5 * DAY)
    assert out["points"] == [] and out["gaps"] == [{"from": clock.t - 6 * DAY, "to": clock.t - 5 * DAY}]


def test_end_in_the_future_means_now_and_gives_the_live_answer(tmp_path: Path) -> None:
    clock = Clock()
    act = make(tmp_path, clock)
    add(act, clock.t - 4)
    live = act.series(600)
    assert act.series(600, end=clock.t + 9999) == live and "end" not in live


def test_check_end_clamps_the_future_and_refuses_what_is_no_longer_kept() -> None:
    assert check_end(NOW + 500, NOW) == NOW
    assert check_end(NOW - DAY, NOW) == NOW - DAY
    for bad in (NOW - (KEEP_DAYS + 1) * DAY, float("nan"), float("inf")):
        with pytest.raises(ValueError, match="30 days|number"):
            check_end(bad, NOW)


def test_the_route_answers_end_and_refuses_bad_input(tmp_path: Path) -> None:
    clock = Clock()
    act = make(tmp_path, clock)
    day_start = math.floor((clock.t - 2 * DAY) / DAY) * DAY
    status, body = act.answer(f"window={int(DAY)}&points=400&end={day_start + DAY}")
    assert status == 200 and body["end"] == day_start + DAY and body["gaps"] == [{"from": day_start, "to": day_start + DAY}]
    assert act.answer("window=60")[0] == 200  # as before: no end means now
    assert act.answer("end=banana")[0] == 400 and act.answer("window=abc")[0] == 400 and act.answer("end=nan")[0] == 400
    status, body = act.answer(f"end={clock.t - 31 * DAY}")
    assert status == 400 and "30 days" in body["error"]
    assert act.answer(f"end={clock.t + 10 * DAY}")[0] == 200  # the future means now


def test_a_25_hour_clock_change_day_fits_in_one_window(tmp_path: Path) -> None:
    clock = Clock()
    act = make(tmp_path, clock)
    day_start = math.floor((clock.t - 3 * DAY) / DAY) * DAY
    add(act, day_start + 30)  # the first half hour of a 25-hour day
    act.compact()
    out = act.series(25 * 3600, points=400, end=day_start + 25 * 3600)
    assert out["window"] == 25 * 3600 and len(out["points"]) == 1
    assert act.series(MAX_WINDOW + 3600, points=400, end=day_start + 25 * 3600)["window"] == MAX_WINDOW  # never more than the stored days (a range of days is allowed since the chart can show several days)


def test_loading_a_full_30_days_keeps_every_row(tmp_path: Path) -> None:
    clock = Clock()
    first_minute = math.floor((clock.t - 29 * DAY) / 60) * 60
    boundary = math.floor((clock.t - DAY) / 60) * 60
    minute_rows = [(float(m), 1.0, 0.0, 0.1) for m in range(int(first_minute), int(boundary), 60)]
    raw_rows = [(boundary + 2.0 * i + 1, 1.0, 0.0, 0.1) for i in range(int(DAY / 2) - 10)]
    assert len(minute_rows) + len(raw_rows) > 80000  # far past the in-memory raw limit
    (tmp_path / "model-activity.log").write_text("".join(f"{t},{w},{r},{c}\n" for t, w, r, c in [*minute_rows, *raw_rows]))
    act = make(tmp_path, clock)
    assert len(act.minutes) == len(minute_rows) and len(act.samples) == len(raw_rows)
    assert (tmp_path / "model-activity.log").read_text().count("\n") == len(minute_rows) + len(raw_rows)
