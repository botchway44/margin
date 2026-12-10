"""The Updates inbox: what scheduled jobs want the person to know. Shown when the app opens and sent as notifications.

    ~/.margin/schedule/updates.json    the newest MAX_ITEMS items (0600)

An item comes from two places: the report at the end of a run (depending on the job's `report` setting) and a
notify_me call the job's model makes DURING a run when it sees what it was told to watch for. Each item has: run (the id of the run that made it, "" when there is none or the item is old: the page then uses the job's latest run),
read (the person has seen it) and notified (a notification was sent, so it is not sent twice).

Optional per-item fields: handled ("done" or "opened"), handledAt (timestamp), and laterUntil (timestamp). A missing field means not handled.

Routes (updates_routes.py): GET /api/updates/needs?limit=N (open urgent items, newest first, and the total) and POST /api/updates/<id>/handle {how, until?}.

The desktop app polls GET /api/updates and sends the native notification and Dock badge itself. When it has not
polled for ACTIVE_SECONDS (the app is closed), the store sends a plain macOS notification instead.
"""

from __future__ import annotations

import json
import os
import re
import secrets
import threading
import time
from collections.abc import Callable
from pathlib import Path

from . import needs_you
from . import sourcelog
from .pager import paginate

MAX_ITEMS = 200
ACTIVE_SECONDS = 90
UPDATE_ID = re.compile(r"^u-[0-9a-f]{8}$")
CONTROL = re.compile(r"[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]")


def clean(text: object, limit: int) -> str:
    """Plain text only, shortened: an update is written by a model that may have read a stranger's page."""
    return CONTROL.sub("", str(text)).strip()[:limit]


def item_link(item: dict) -> str:
    """The margin:// link a notification for this update carries: clicking it opens (or launches) Margin on the item itself."""
    from urllib.parse import urlencode

    fields = {"update": item.get("id"), "job": item.get("job"), "run": item.get("run"), "task": item.get("task")}
    plain = {k: str(v) for k, v in fields.items() if v and re.fullmatch(r"[A-Za-z0-9._:-]{1,120}", str(v))}
    return "margin://open" + ("?" + urlencode(plain) if plain else "")


class Updates:
    def __init__(self, file: Path, fallback: Callable[[str, str, str], None] | None = None, clock: Callable[[], float] = time.time) -> None:
        self.file = file
        self.fallback = fallback
        self.clock = clock
        self._lock = threading.RLock()
        self._last_poll = 0.0

    def _read(self) -> list[dict]:
        try:
            data = json.loads(self.file.read_text(encoding="utf-8"))
        except (OSError, json.JSONDecodeError):
            return []
        return [i for i in data if isinstance(i, dict) and UPDATE_ID.match(str(i.get("id", "")))] if isinstance(data, list) else []

    def _write(self, items: list[dict]) -> None:
        self.file.parent.mkdir(parents=True, exist_ok=True)
        temp = self.file.with_suffix(".tmp")
        kept = list(reversed(needs_you.trim(list(reversed(items)), MAX_ITEMS, self.clock())))
        try:
            with os.fdopen(os.open(temp, os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600), "w", encoding="utf-8") as handle:
                os.fchmod(handle.fileno(), 0o600)  # an old temp file left by a crash keeps its mode, so set it before any write
                handle.write(json.dumps(kept, indent=1))
                handle.flush()
                os.fsync(handle.fileno())
            os.replace(temp, self.file)
        except BaseException:
            temp.unlink(missing_ok=True)
            raise
        folder = os.open(self.file.parent, os.O_RDONLY)
        try:
            os.fsync(folder)
        finally:
            os.close(folder)

    def desktop_active(self) -> bool:
        return self.clock() - self._last_poll < ACTIVE_SECONDS

    def add(self, job_id: str, job_name: str, title: object, body: object, kind: str = "report", urgent: bool = False, run: str = "", task: str = "") -> dict:
        item = {"id": "u-" + secrets.token_hex(4), "time": self.clock(), "job": job_id, "jobName": clean(job_name, 80), "run": clean(run, 80),
                "kind": kind, "task": clean(task, 80), "urgent": bool(urgent), "title": clean(title, 100) or "Update", "body": clean(body, 800), "read": False, "notified": False}
        with self._lock:
            self._write(self._read() + [item])
        sourcelog.write("updates", "add", id=item["id"], job=job_id, kind=kind, urgent=item["urgent"])
        if not self.desktop_active() and self.fallback:
            try:
                self.fallback(item["title"], item["body"], item_link(item))
                self.mark(item["id"], notified=True)
                sourcelog.write("updates", "notified", id=item["id"], how="system notification")
            except Exception as error:  # noqa: BLE001  a failed notification must never fail the run
                sourcelog.write("updates", "notify.failed", id=item["id"], error=type(error).__name__)
        return item

    def list(self, unread_only: bool = False, limit: int = 100, from_desktop: bool = False, cursor: str | None = None) -> dict:
        """The newest `limit` items (a page), with `nextCursor` for the page after it; `unread` counts all of them."""
        if from_desktop:
            self._last_poll = self.clock()
        items = self._read()
        unread = sum(1 for i in items if not i["read"])
        shown = [i for i in items if not (unread_only and i["read"])]
        page, next_cursor = paginate(list(reversed(shown)), lambda i: [i.get("time", 0), i["id"]], limit, cursor)
        return {"items": page, "unread": unread, "total": len(shown), "nextCursor": next_cursor, "hasMore": next_cursor is not None}

    def mark(self, ids: object = None, read: bool | None = None, notified: bool | None = None, everything: bool = False) -> int:
        wanted = {ids} if isinstance(ids, str) else set(ids) if isinstance(ids, list) else set()
        count = 0
        with self._lock:
            items = self._read()
            for item in items:
                if everything or item["id"] in wanted:
                    if read is not None:
                        item["read"] = read
                    if notified is not None:
                        item["notified"] = notified
                    count += 1
            self._write(items)
        return count

    def clear(self, ids: object = None, everything: bool = False) -> int:
        wanted = set(ids) if isinstance(ids, list) else set()
        with self._lock:
            items = self._read()
            keep = [] if everything else [i for i in items if i["id"] not in wanted]
            self._write(keep)
        return len(items) - len(keep)

    def handle(self, update_id: str, how: str, until: float | None = None) -> dict | None:
        """Mark an update as done, opened, or later. Returns the updated item, or None when there is no such update or the
        size limit dropped it in this same write. Raises ValueError (a plain sentence) when the answer cannot be taken."""
        problem = needs_you.check_handle(how, until, self.clock())
        if problem:
            raise ValueError(problem)
        with self._lock:
            items = self._read()
            item = next((i for i in items if i.get("id") == update_id), None)
            if item is None:
                return None
            if how in ("done", "opened"):
                item["handled"] = how
                item["handledAt"] = self.clock()
                item["read"] = True
            elif how == "later":
                item["laterUntil"] = until
            self._write(items)
            sourcelog.write("updates", "handled", id=update_id, how=how)
            return item if any(i["id"] == update_id for i in self._read()) else None

    def needs(self, limit: int = 3) -> dict:
        """Return the open urgent items (newest first) with a total count."""
        now = self.clock()
        open_items = [i for i in reversed(self._read()) if needs_you.is_open(i, now)]
        return {"items": open_items[:limit], "total": len(open_items)}
