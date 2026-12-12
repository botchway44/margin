"""When a scheduled job runs. One text in, the next time out. Local time of this Mac. Standard library only.

A schedule is written as ONE text, so a model can pass it as a single argument:

    0 9 * * 1-5          a cron expression: minute hour day-of-month month day-of-week
    @daily               @hourly @daily @midnight @weekly @monthly @yearly @annually
    every 30m            every 2h, every 1d (never less than 5 minutes)
    in 10m               once, 10 minutes from now (s, m, h, d)
    at 2026-12-07 09:00  once, at that local time
    when idle            once a day, when the model is idle (the scheduler decides when; schedule.py)

Cron fields accept *, lists (1,15), ranges (1-5), steps (*/15, 10-50/10) and names (jan, mon). Day-of-week
0 and 7 are both Sunday. As in cron, when both day-of-month and day-of-week are restricted a day matches if
EITHER does. A schedule that fires more often than every MIN_GAP_SECONDS is refused.
"""

from __future__ import annotations

import re
import time
from dataclasses import dataclass
from datetime import datetime, timedelta

MIN_GAP_SECONDS = 300
MAX_AHEAD_DAYS = 366 * 8  # far enough to find a 29 February
MAX_SECONDS = 8 * 365 * 86400  # no length of time above eight years
MACROS = {
    "@hourly": "0 * * * *",
    "@daily": "0 0 * * *",
    "@midnight": "0 0 * * *",
    "@weekly": "0 0 * * 0",
    "@monthly": "0 0 1 * *",
    "@yearly": "0 0 1 1 *",
    "@annually": "0 0 1 1 *",
}
MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"]
DAYS = ["sun", "mon", "tue", "wed", "thu", "fri", "sat"]
UNITS = {"s": 1, "m": 60, "h": 3600, "d": 86400}


class ScheduleError(ValueError):
    """The text is not a schedule we understand."""


@dataclass(frozen=True)
class Spec:
    """kind is cron, every or at. cron: the field sets. every: seconds. at: epoch seconds."""

    kind: str
    minutes: frozenset[int] = frozenset()
    hours: frozenset[int] = frozenset()
    days: frozenset[int] = frozenset()
    months: frozenset[int] = frozenset()
    weekdays: frozenset[int] = frozenset()
    days_any: bool = True
    weekdays_any: bool = True
    seconds: int = 0
    at: float = 0.0

    def to_json(self) -> dict[str, object]:
        if self.kind == "every":
            return {"kind": "every", "seconds": self.seconds}
        if self.kind == "at":
            return {"kind": "at", "at": self.at}
        if self.kind == "idle":
            return {"kind": "idle"}
        return {"kind": "cron"}


def _number(token: str, names: list[str], low: int, base: int, name: str) -> int:
    """One value of a field: a number, or a name (jan, mon) that stands for base + its position."""
    token = token.strip().lower()
    if token in names:
        return names.index(token) + base
    if not (token.isascii() and token.isdigit()):
        raise ScheduleError(f"{name}: '{token}' is not a number{' or a name' if names else ''}")
    return int(token)


def _field(text: str, low: int, high: int, name: str, names: list[str] | None = None, base: int = 0) -> tuple[frozenset[int], bool]:
    names = names or []
    values: set[int] = set()
    unrestricted = False
    for part in text.split(","):
        if not part:
            raise ScheduleError(f"{name}: empty item in '{text}'")
        body, _, step_text = part.partition("/")
        if "/" in part and not (step_text.isascii() and step_text.isdigit() and int(step_text) >= 1):
            raise ScheduleError(f"{name}: the step in '{part}' must be a whole number from 1")
        step = int(step_text) if step_text else 1
        if body == "*":
            first, last = low, high
            unrestricted = unrestricted or step == 1
        elif "-" in body:
            a, _, b = body.partition("-")
            first, last = _number(a, names, low, base, name), _number(b, names, low, base, name)
        else:
            first = _number(body, names, low, base, name)
            last = high if step_text else first
        if not (low <= first <= high and low <= last <= high):
            raise ScheduleError(f"{name}: {part} is outside {low}-{high}")
        if first > last:
            raise ScheduleError(f"{name}: the range {part} runs backwards")
        values.update(v % 7 if name == "day-of-week" else v for v in range(first, last + 1, step))
    return frozenset(values), unrestricted


def parse_cron(text: str) -> Spec:
    fields = MACROS.get(text.strip().lower(), text).split()
    if len(fields) != 5:
        raise ScheduleError("a cron expression has five fields: minute hour day-of-month month day-of-week (for example 0 9 * * 1-5)")
    minutes, _ = _field(fields[0], 0, 59, "minute")
    hours, _ = _field(fields[1], 0, 23, "hour")
    days, days_any = _field(fields[2], 1, 31, "day-of-month")
    months, _ = _field(fields[3], 1, 12, "month", MONTHS, 1)
    weekdays, weekdays_any = _field(fields[4], 0, 7, "day-of-week", DAYS, 0)
    return Spec("cron", minutes, hours, days, months, weekdays, days_any, weekdays_any)


def _duration(text: str) -> int:
    match = re.fullmatch(r"\s*([0-9]{1,9})\s*([smhd])[a-z]*\s*", text.lower())
    if not match:
        raise ScheduleError(f"'{text.strip()[:40]}' is not a length of time: use a number and s, m, h or d (30m, 2h, 1d)")
    seconds = int(match.group(1)) * UNITS[match.group(2)]
    if seconds > MAX_SECONDS:
        raise ScheduleError("that is more than eight years")
    return seconds


def parse_schedule(text: object, now: float | None = None, stored: bool = False) -> Spec:
    """stored=True: a schedule read back from the job file. It was checked when it was made, and a one-time
    moment may be in the past by now."""
    if not isinstance(text, str) or not text.strip():
        raise ScheduleError("the schedule is empty")
    text = text.strip()
    now = time.time() if now is None else now
    lower = text.lower()
    if re.fullmatch(r"when\s+idle", lower):
        return Spec("idle")
    if lower.startswith("every "):
        seconds = _duration(lower[6:])
        if seconds < MIN_GAP_SECONDS:
            raise ScheduleError(f"a job may not run more often than every {MIN_GAP_SECONDS // 60} minutes")
        return Spec("every", seconds=seconds)
    if lower.startswith("in "):
        seconds = _duration(lower[3:])
        if seconds < 1:
            raise ScheduleError("'in' needs a length of time above zero")
        if now + seconds > now + MAX_SECONDS:
            raise ScheduleError("that is more than eight years")
        return Spec("at", at=now + seconds)  # the caller saves canonical() so the moment stays fixed
    if lower.startswith("at "):
        raw = text[3:].strip().replace("T", " ")
        for form in ("%Y-%m-%d %H:%M", "%Y-%m-%d %H:%M:%S"):
            try:
                when = datetime.strptime(raw, form).timestamp()
            except ValueError:
                continue
            if when <= now and not stored:
                raise ScheduleError(f"{raw} is in the past")
            return Spec("at", at=when)
        raise ScheduleError("at needs a local date and time like 'at 2026-12-07 09:00'")
    spec = parse_cron(text)
    if stored:
        return spec
    # refuse a cron that fires more often than the minimum, judged on the next few times it fires
    start = datetime.fromtimestamp(now)
    times: list[datetime] = []
    cursor = start
    for _ in range(6):
        cursor = _next_cron(spec, cursor)
        times.append(cursor)
    minutes_of_day = sorted(h * 60 + m for h in spec.hours for m in spec.minutes)
    around = [b - a for a, b in zip(minutes_of_day, minutes_of_day[1:])] + [minutes_of_day[0] + 1440 - minutes_of_day[-1]]
    if min(around) * 60 < MIN_GAP_SECONDS and len(minutes_of_day) > 1:  # also the step from one day's last time to the next day's first
        raise ScheduleError(f"a job may not run more often than every {MIN_GAP_SECONDS // 60} minutes")
    if any((b - a).total_seconds() < MIN_GAP_SECONDS for a, b in zip(times, times[1:])):
        raise ScheduleError(f"a job may not run more often than every {MIN_GAP_SECONDS // 60} minutes")
    return spec


def _next_cron(spec: Spec, after: datetime) -> datetime:
    """The first matching minute strictly after `after`."""
    start = after.replace(second=0, microsecond=0) + timedelta(minutes=1)
    minutes, hours = sorted(spec.minutes), sorted(spec.hours)
    day = start.replace(hour=0, minute=0)
    for offset in range(MAX_AHEAD_DAYS):
        current = day + timedelta(days=offset)
        if current.month not in spec.months:
            continue
        in_month = current.day in spec.days
        in_week = ((current.weekday() + 1) % 7) in spec.weekdays
        if spec.days_any and spec.weekdays_any:
            ok = True
        elif spec.days_any:
            ok = in_week
        elif spec.weekdays_any:
            ok = in_month
        else:
            ok = in_month or in_week
        if not ok:
            continue
        floor = (start.hour, start.minute) if offset == 0 else (0, 0)
        for h in hours:
            for m in minutes:
                if (h, m) >= floor:
                    return current.replace(hour=h, minute=m)
    raise ScheduleError("this schedule never happens (for example 31 February)")


def next_run(spec: Spec, after: float) -> float | None:
    """The next time (epoch seconds) strictly after `after`. None: a one-time job whose moment has passed."""
    if spec.kind == "every":
        return after + spec.seconds
    if spec.kind == "at":
        return spec.at if spec.at > after else None
    if spec.kind == "idle":
        return after  # "not before": the scheduler starts it when the model is idle
    cursor = after
    for _ in range(4):
        found = _next_cron(spec, datetime.fromtimestamp(cursor)).timestamp()
        if found > after:  # when the clocks go back, a local time can map to an instant that is already past
            return found
        cursor = after + 1800
    return after + MIN_GAP_SECONDS


def canonical(text: str, spec: Spec) -> str:
    """What to save: 'in 10m' becomes a fixed 'at ...', so the moment does not move every time the file is read."""
    if spec.kind == "at":
        try:
            return "at " + datetime.fromtimestamp(spec.at).strftime("%Y-%m-%d %H:%M:%S")
        except (OSError, OverflowError, ValueError) as error:
            raise ScheduleError("that moment is out of range") from error
    if spec.kind == "idle":
        return "when idle"
    return text.strip()
