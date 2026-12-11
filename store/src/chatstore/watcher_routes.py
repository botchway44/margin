"""GET /api/watcher and POST /api/watcher/install|remove: the login item that keeps the store running (launchagent.py)."""

from __future__ import annotations

from collections.abc import Callable

from .instance import Instance
from .launchagent import Launchd, WatcherError

NOT_OFFERED = {"error": "the background watcher is not offered by this store"}


def info(watcher: Launchd, instance: Instance | None) -> tuple[int, dict]:
    status = watcher.status()
    summary = instance.summary() if instance is not None else {"lastStart": None, "restartCount": 0, "events": []}
    return 200, {"supported": status.supported, "installed": status.installed, "running": status.running, "label": status.label, "plist": status.plist,
                 "logs": str(watcher.log_dir), **summary}


def change(watcher: Launchd, action: str) -> tuple[int, dict, Callable[[], None] | None]:
    """Turn the login item on or off. The third part runs after the answer is sent: when launchd started this store, stopping its job ends it."""
    try:
        if action == "install":
            watcher.install()
            return 200, {"installed": True}, None
        finish = watcher.remove()
    except WatcherError as error:
        return 409, {"error": str(error)}, None
    if not watcher.is_own_job():
        finish()
        return 200, {"installed": False}, None
    return 200, {"installed": False, "storeStops": True}, finish
