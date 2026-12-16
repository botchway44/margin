"""The time and count limits of the fenced shell, as one frozen table per setting (C-422 D9). One constant per number used to live in shell_routes.py, fence_run.py and fence_jobs.py.

`STANDARD` is what the shell has always had. `LONG` is what "Let commands run longer and in parallel" (Settings > Tools > This is my own Mac) switches to. The caps stay finite:
every running command holds a store thread and a pipe, and every kept result holds memory. The 20,000-character command limit is a parse limit, not one of these.
"""

from __future__ import annotations

from dataclasses import dataclass


@dataclass(frozen=True)
class ShellLimits:
    default_timeout: int  # seconds a foreground command runs when the model gives no time
    max_timeout: int  # seconds, the most a foreground command may ask for
    background_seconds: int  # the longest a background command (or one moved there) may run
    max_running: int  # commands running at once in the whole store
    per_conversation: int  # ... and in one chat
    ring_bytes: int  # what one job keeps of its output: the end of it
    keep_finished: int  # seconds a finished job can still be read
    max_finished: int  # finished jobs kept at once (oldest dropped first)
    max_finished_bytes: int  # what all finished jobs together may keep of their output


STANDARD = ShellLimits(
    default_timeout=120, max_timeout=600, background_seconds=4 * 3600,
    max_running=8, per_conversation=4,
    ring_bytes=1_000_000, keep_finished=600, max_finished=40, max_finished_bytes=16_000_000,
)

LONG = ShellLimits(
    default_timeout=600, max_timeout=3600, background_seconds=24 * 3600,
    max_running=16, per_conversation=8,
    ring_bytes=4_000_000, keep_finished=3600, max_finished=80, max_finished_bytes=64_000_000,
)


def limits_for(long_runs: bool) -> ShellLimits:
    return LONG if long_runs else STANDARD
