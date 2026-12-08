"""Never let a TEST store reach the person's screen (2026-12-08: a test store's "Ready for your review" banner popped up on the owner's Mac).

A real notification is sent only when none of these hold: MARGIN_NO_NOTIFY is set, a test harness marks the process
(MARGIN_TEST_OFFSCREEN, PYTEST_CURRENT_TEST), or the data folder lives under the system temp folder (every test makes
its own there). In those cases the notification is only written to `notifications-suppressed.log` in the data folder,
so a test can still see that one was asked for.
"""
from __future__ import annotations

import json
import os
import tempfile
import time
from collections.abc import Callable, Mapping
from pathlib import Path

SWITCHES = ("MARGIN_NO_NOTIFY", "MARGIN_TEST_OFFSCREEN", "PYTEST_CURRENT_TEST")
LOG_NAME = "notifications-suppressed.log"


def suppressed(home: Path, env: Mapping[str, str] | None = None) -> bool:
    env = os.environ if env is None else env
    if any(env.get(name) for name in SWITCHES):
        return True
    temp = Path(tempfile.gettempdir()).resolve()
    return temp in Path(home).resolve().parents or Path(home).resolve() == temp


def fallback_for(home: Path, send: Callable[[str, str, str], None], env: Mapping[str, str] | None = None) -> Callable[[str, str, str], None]:
    """The function the update inbox calls when the desktop app is not running: `send` for real, a recorder under test."""

    def notify(title: str, body: str, link: str = "") -> None:
        if not suppressed(home, env):
            send(title, body, link)
            return
        try:
            Path(home).mkdir(parents=True, exist_ok=True)
            with (Path(home) / LOG_NAME).open("a", encoding="utf-8") as log:
                log.write(json.dumps({"time": time.time(), "title": title, "body": body, "link": link}) + "\n")
        except OSError:
            pass  # recording is only for tests; never fail a run over it

    return notify
