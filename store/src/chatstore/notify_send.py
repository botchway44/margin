"""The notification the store sends when the desktop app is NOT running (while it runs, the app shows its own).

The banner is made by Margin itself: the app is started in notify-only mode (`Margin --notify-only ...`, desktop/notify-helper.js), so it
carries Margin's name and icon and a click runs `open margin://...`, which launches Margin on the item. macOS asks once to allow
notifications from Margin (System Settings > Notifications). Only when no Margin app can be found does it fall back to osascript, whose
banner says Script Editor and cannot open anything (it is the old behaviour, kept so nothing is lost silently).
"""
from __future__ import annotations

import os
import subprocess
import sys
from collections.abc import Mapping
from pathlib import Path

REPO_ROOT = Path(__file__).resolve().parents[3]
SYSTEM_APPLICATIONS = Path("/Applications")


def app_binary(env: Mapping[str, str] | None = None, home: Path | None = None) -> Path | None:
    """The Margin app's executable: MARGIN_APP_BIN, the app made in this checkout, then /Applications and ~/Applications."""
    source: Mapping[str, str] = os.environ if env is None else env
    home = home or Path.home()
    override = source.get("MARGIN_APP_BIN")
    if override:
        found = Path(override)
        return found if found.is_file() else None
    for base in (REPO_ROOT / "desktop" / "build", SYSTEM_APPLICATIONS, home / "Applications"):
        found = base / "Margin.app" / "Contents" / "MacOS" / "Margin"
        if found.is_file():
            return found
    return None


def helper_command(binary: Path, title: str, body: str, link: str) -> list[str]:
    """The text goes in as separate arguments, never into a shell or a script."""
    return [str(binary), "--notify-only", "--title", title[:100], "--body", body[:200] or "(no report)", "--link", link]


def osascript_notification(title: str, body: str) -> None:
    script = "on run argv\ndisplay notification (item 2 of argv) with title (item 1 of argv)\nend run"
    subprocess.run(["osascript", "-e", script, title[:100], body[:200] or "(no report)"], capture_output=True, timeout=10, check=False)


def send_notification(title: str, body: str, link: str = "") -> None:
    if sys.platform != "darwin":
        return
    binary = app_binary()
    if binary is None:
        osascript_notification(title, body)
        return
    subprocess.Popen(helper_command(binary, title, body, link), stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, start_new_session=True)  # lives until clicked
