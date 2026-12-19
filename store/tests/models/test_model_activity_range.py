"""Tests for the model-activity chart showing a date range of up to the 30 stored days."""

import math
from pathlib import Path

import pytest

from chatstore.model_activity import KEEP_DAYS, ModelActivity

DAY = 86400.0
NOW = 40 * DAY + 3600.0 * 5 + 17  # an arbitrary "now", not on a minute boundary


class Clock:
    """A fake clock that can be advanced manually."""

    def __init__(self, t: float = NOW) -> None:
        self.t = t

    def __call__(self) -> float:
        return self.t


def make(tmp: Path, clock: Clock) -> ModelActivity:
    """Create a ModelActivity with a fake clock and no fetch."""
    return ModelActivity("http://x", fetch=lambda url: [], clock=clock, path=tmp / "model-activity.log")


def add(act: ModelActivity, t: float, wrote: float = 1.0, read: float = 0.0, context: float = 0.1) -> None:
    """Add a sample at time t."""
    act.samples.append((t, wrote, read, context))


def test_seven_day_window_with_end_now_returns_rows_spread_over_the_week(tmp_path: Path) -> None:
    """A 7-day window with end=now returns rows spread over the whole 7 days."""
    clock = Clock()
    act = make(tmp_path, clock)
    # Add samples spread over the last 7 days
    start = clock.t - 7 * DAY
    for i in range(100):
        add(act, start + i * (7 * DAY / 100))
    act.compact()
    out = act.series(7 * DAY, points=1000, end=clock.t)
    assert len(out["points"]) > 0
    # The first row is one of the first samples (the one at exactly the window start is left out: the window is open at its start)
    spacing = (7 * DAY) / 100
    assert out["points"][0]["t"] <= start + 2 * spacing
    assert len(out["points"]) <= 1000


def test_thirty_day_window_works_and_reports_the_window_it_used(tmp_path: Path) -> None:
    """A 30-day window works and the answer reports the window it used."""
    clock = Clock()
    act = make(tmp_path, clock)
    # Add samples spread over the last 30 days
    start = clock.t - 30 * DAY
    for i in range(100):
        add(act, start + i * (30 * DAY / 100))
    act.compact()
    out = act.series(30 * DAY, points=1000, end=clock.t)
    assert out["window"] == 30 * DAY
    assert len(out["points"]) > 0


def test_window_longer_than_31_days_is_clamped_to_max_window(tmp_path: Path) -> None:
    """A window longer than 31 days is clamped to MAX_WINDOW, not rejected."""
    clock = Clock()
    act = make(tmp_path, clock)
    # Add some samples
    add(act, clock.t - 100)
    act.compact()
    # Request a window longer than 31 days
    out = act.series(32 * DAY, points=1000, end=clock.t)
    max_window = (KEEP_DAYS + 1) * 24 * 3600
    assert out["window"] == max_window


def test_window_of_25_hours_still_works_as_before(tmp_path: Path) -> None:
    """A window of 25h still works as before (existing behaviour)."""
    clock = Clock()
    act = make(tmp_path, clock)
    # Add samples in a 25-hour window
    start = clock.t - 25 * 3600
    for i in range(50):
        add(act, start + i * (25 * 3600 / 50))
    act.compact()
    out = act.series(25 * 3600, points=1000, end=clock.t)
    assert out["window"] == 25 * 3600
    assert len(out["points"]) > 0


def test_end_older_than_30_days_is_still_refused(tmp_path: Path) -> None:
    """An end older than 30 days is still refused (400 through answer())."""
    clock = Clock()
    act = make(tmp_path, clock)
    # Request an end older than 30 days
    old_end = clock.t - (KEEP_DAYS + 1) * DAY
    status, body = act.answer(f"window={DAY}&end={old_end}")
    assert status == 400
    assert "30 days" in body["error"]


def test_seven_day_window_has_at_most_the_requested_points(tmp_path: Path) -> None:
    """A 7-day window with end=now returns at most the requested points."""
    clock = Clock()
    act = make(tmp_path, clock)
    # Add many samples
    start = clock.t - 7 * DAY
    for i in range(1000):
        add(act, start + i * (7 * DAY / 1000))
    act.compact()
    out = act.series(7 * DAY, points=50, end=clock.t)
    assert len(out["points"]) <= 50


def test_thirty_day_window_with_end_now_returns_rows(tmp_path: Path) -> None:
    """A 30-day window with end=now returns rows."""
    clock = Clock()
    act = make(tmp_path, clock)
    # Add samples spread over the last 30 days
    start = clock.t - 30 * DAY
    for i in range(200):
        add(act, start + i * (30 * DAY / 200))
    act.compact()
    out = act.series(30 * DAY, points=1000, end=clock.t)
    assert len(out["points"]) > 0
    assert out["window"] == 30 * DAY


def test_window_exactly_31_days_is_allowed(tmp_path: Path) -> None:
    """A window of exactly 31 days is allowed (MAX_WINDOW)."""
    clock = Clock()
    act = make(tmp_path, clock)
    # Add some samples
    add(act, clock.t - 100)
    act.compact()
    # Request exactly 31 days
    max_window = (KEEP_DAYS + 1) * 24 * 3600
    out = act.series(max_window, points=1000, end=clock.t)
    assert out["window"] == max_window
