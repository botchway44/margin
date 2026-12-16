"""POST /api/prefs and /api/prefs/import: the settings the app keeps in prefs.json (prefs.py). The content type is checked by the caller."""

from __future__ import annotations

import json
from collections.abc import Callable

from .folderguard import GRANTS_KEY
from .prefs import Prefs, PrefsError


def change(prefs: Prefs | None, read_body: Callable[[], bytes], importing: bool, after_change: Callable[[], None] | None = None) -> tuple[int, dict]:
    """`after_change` runs once a setting was written (or imported): the store uses it to rewrite the "This is my own Mac" mirror (local_access.py)."""
    if prefs is None:
        return 404, {"error": "settings are not kept here"}
    try:
        body = json.loads(read_body() or b"{}")  # read inside the try: a Content-Length that is not a number is a 400, as it was in server.py
        if not isinstance(body, dict):
            raise PrefsError("send an object")
        if importing:
            imported = prefs.import_once(body.get("items"))
            if after_change is not None:
                after_change()
            return 200, {"imported": imported}
        if body.get("key") == GRANTS_KEY:  # only a click on the permission card may add to it (folderguard.py)
            raise PrefsError("that setting is changed from the permission card only")
        prefs.set(body.get("key"), body.get("value"))
        if after_change is not None:
            after_change()
        return 200, {"ok": True}
    except (PrefsError, ValueError) as error:
        return 400, {"error": str(error)}
