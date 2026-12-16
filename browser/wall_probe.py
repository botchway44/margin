"""Tells the model when a page in the hidden browser is a login wall (browser/login_wall.js runs in the page).

The reply gets `wall: {"why": <one of REASONS>}` and nothing else from the page: no words of it, so a page cannot write the hint.
The words the model reads are put together by the app (the UI and store/src/chatstore/connectors/wall_hint.py), outside the page's fence.
"""

from __future__ import annotations

import json

LOGIN_WALL = "/opt/agent/login_wall.js"
REASONS = ("status", "redirect", "captcha", "password")


class WallProbe:
    def __init__(self, path: str = LOGIN_WALL) -> None:
        with open(path, encoding="utf-8") as file:
            self.script = file.read()
        # tab -> (requested address, HTTP status, final address): the status only counts while the tab is still on that page
        self.loads: dict[int, tuple[str, int | None, str]] = {}

    def loaded(self, tab: int, requested: str, status: int | None, final: str) -> None:
        self.loads[tab] = (requested, status, final)

    def forget(self, tab: int) -> None:
        self.loads.pop(tab, None)

    async def check(self, page: object, tab: int) -> dict:
        """{"wall": {"why": ...}} when the page is a login wall, else {}. An error in the probe means no hint."""
        requested, status, final = self.loads.get(tab, ("", None, ""))
        if page.url != final:  # the tab moved on (a click): the load's status and redirect say nothing about this page
            requested, status = "", None
        try:
            why = await page.evaluate(f"({self.script})({json.dumps({'status': status, 'requested': requested})})")
        except Exception:  # noqa: BLE001  a page that cannot be probed gets no hint
            return {}
        return {"wall": {"why": why}} if why in REASONS else {}
