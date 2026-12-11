"""POST /api/prefs and /api/prefs/import: the settings the app keeps in prefs.json (prefs.py). The content type is checked by the caller."""

from __future__ import annotations

import json

from .folderguard import GRANTS_KEY
from .prefs import Prefs, PrefsError


def change(prefs: Prefs | None, raw: bytes, importing: bool) -> tuple[int, dict]:
    if prefs is None:
        return 404, {"error": "settings are not kept here"}
    try:
        body = json.loads(raw or b"{}")
        if not isinstance(body, dict):
            raise PrefsError("send an object")
        if importing:
            return 200, {"imported": prefs.import_once(body.get("items"))}
        if body.get("key") == GRANTS_KEY:  # only a click on the permission card may add to it (folderguard.py)
            raise PrefsError("that setting is changed from the permission card only")
        prefs.set(body.get("key"), body.get("value"))
        return 200, {"ok": True}
    except (PrefsError, ValueError) as error:
        return 400, {"error": str(error)}
