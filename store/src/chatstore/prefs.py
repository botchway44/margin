"""The app's settings, kept in a file the store owns (~/.llama-ui-lab/prefs.json, mode 0600).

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

    def all(self) -> dict[str, str]:
        with self.lock:
            return self._read()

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
            self._write(data)
            return len(data)
