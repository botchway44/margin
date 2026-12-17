"""The app's settings, kept in a file the store owns (~/.margin/prefs.json, mode 0600).

The UI used to keep them in the browser's localStorage, which is lost with the browser profile and is not shared
between the desktop app and a browser tab. Now every setting is one key with a string value (the same strings the
UI wrote before), and this file is the only place they live. The UI loads them all once at start and writes one
key at a time, so a write can never wipe keys it did not touch.
"""

from __future__ import annotations

import json
import os
import re
import threading
import time
from pathlib import Path

KEY = re.compile(r"^[A-Za-z0-9._:\-]{1,200}$")
MAX_VALUE = 256 * 1024
MAX_TOTAL = 4 * 1024 * 1024
OLD_PREFIX = "LlamaUi."  # the app's old settings prefix
NEW_PREFIX = "Margin."
MOVED_MARK = "Margin._copiedFromLlamaUi"  # set once the old keys were copied: a setting the person resets later must not come back


class PrefsError(ValueError):
    pass


class Prefs:
    def __init__(self, path: Path) -> None:
        self.path = path
        self.lock = threading.Lock()

    def _read(self) -> dict[str, str]:
        try:
            data = json.loads(self.path.read_text())
        except FileNotFoundError:
            return {}
        except (OSError, ValueError):
            # a broken file is kept aside, never silently overwritten
            self.path.rename(self.path.with_name(f"prefs.corrupt-{int(time.time())}.json"))
            return {}
        return {k: v for k, v in data.items() if isinstance(k, str) and isinstance(v, str)} if isinstance(data, dict) else {}

    def _write(self, data: dict[str, str]) -> None:
        text = json.dumps(data, indent=1, sort_keys=True)
        if len(text) > MAX_TOTAL:
            raise PrefsError("settings are over 4 MB")
        self.path.parent.mkdir(parents=True, exist_ok=True)
        tmp = self.path.with_suffix(".tmp")
        fd = os.open(tmp, os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600)
        with os.fdopen(fd, "w") as f:
            f.write(text)
            f.flush()
            os.fsync(f.fileno())
        os.replace(tmp, self.path)

    def status(self) -> str:
        """`fresh`: there is no settings file and none was ever set aside (a store that never ran). `corrupt`: the file cannot be read now, or a broken one was set aside before and nothing was saved since.
        `ok`: a file that reads. "This is my own Mac" (local_access.py) takes its default ONLY for `fresh`: a store that lost its settings must not come back with every switch on."""
        try:
            json.loads(self.path.read_text())
        except FileNotFoundError:
            return "corrupt" if any(self.path.parent.glob(f"{self.path.stem}.corrupt-*.json")) else "fresh"
        except (OSError, ValueError):
            return "corrupt"
        return "ok"

    def _read_status(self) -> tuple[dict[str, str], str]:
        """(the settings, how the file was). One read: the file as `fresh` (no file, none set aside), `corrupt` (unreadable now, or set aside as broken before) or `ok`."""
        try:
            data = json.loads(self.path.read_text())
        except FileNotFoundError:
            return {}, "corrupt" if any(self.path.parent.glob(f"{self.path.stem}.corrupt-*.json")) else "fresh"
        except (OSError, ValueError):
            self.path.rename(self.path.with_name(f"prefs.corrupt-{int(time.time())}.json"))  # a broken file is kept aside, never silently overwritten
            return {}, "corrupt"
        return ({k: v for k, v in data.items() if isinstance(k, str) and isinstance(v, str)} if isinstance(data, dict) else {}), "ok"

    def snapshot(self) -> tuple[dict[str, str], str]:
        """`all()` and `status()` from ONE read (a file replaced between two reads must not give a state and a status of different files)."""
        with self.lock:
            data, status = self._read_status()
            if status == "ok" and self._copy_old_keys(data):
                self._write(data)
            return data, status

    def _copy_old_keys(self, data: dict[str, str]) -> bool:
        """Once: every LlamaUi.x with no Margin.x gets a Margin.x copy. The old key stays, so no setting is ever lost."""
        if MOVED_MARK in data or not any(key.startswith(OLD_PREFIX) for key in data):
            return False
        for key, value in list(data.items()):
            if key.startswith(OLD_PREFIX):
                data.setdefault(NEW_PREFIX + key[len(OLD_PREFIX):], value)
        data[MOVED_MARK] = "1"
        return True

    def all(self) -> dict[str, str]:
        with self.lock:
            data = self._read()
            if self._copy_old_keys(data):
                self._write(data)
            return data

    def set(self, key: object, value: object) -> None:
        """value None removes the key."""
        if not isinstance(key, str) or not KEY.match(key):
            raise PrefsError("a setting's key is letters, digits and . _ : - (at most 200)")
        if value is not None and not isinstance(value, str):
            raise PrefsError("a setting's value is a string")
        if isinstance(value, str) and len(value) > MAX_VALUE:
            raise PrefsError("that setting is over 256 KB")
        with self.lock:
            data = self._read()
            if value is None:
                if key not in data:
                    return
                data.pop(key)
            else:
                if data.get(key) == value:
                    return
                data[key] = value
            self._write(data)

    def import_once(self, items: object) -> int:
        """Bring the browser's old settings over, only into an empty file (so it can never overwrite real ones)."""
        if not isinstance(items, dict):
            raise PrefsError("items is an object of key: string")
        with self.lock:
            data = self._read()
            if data:
                return 0
            for key, value in items.items():
                if isinstance(key, str) and KEY.match(key) and isinstance(value, str) and len(value) <= MAX_VALUE:
                    data[key] = value
            imported = len(data)
            self._copy_old_keys(data)
            self._write(data)
            return imported
