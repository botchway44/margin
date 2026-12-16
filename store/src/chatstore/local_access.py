"""'This is my own Mac': the switches that open the model's shell and browsers to local things (board C-422, docs/plans/local-access.md).

The six switches are keys inside `Margin.config`, the JSON the settings page keeps in prefs.json (prefs.py). They are READ HERE, per command, never cached
past a save, so a flip works on the next call without a restart (D8). Rules for a value (D2, fail closed):

- the key is missing from the config (an install that never saved it), or there is no config at all: `OWN_MAC_DEFAULT` applies;
- the value is exactly `true` or `false`: that is the answer;
- anything else (a string, a number, null, a broken config text): OFF.

`OWN_MAC_DEFAULT` is the ONE constant that decides what a fresh or upgraded install gets (the page has its twin in settings.constants.ts: OWN_MAC_DEFAULT).
The owner is the only user of this build, so it is ON; a public release flips this one line (test_local_access.py pins the value).

Some things stay closed whatever a switch says (D3): Margin's own TCP ports (`margin_ports`), Margin's single-instance socket, and the ways to start or hand
Margin a folder. This module only names the ports; fence_profile.py and the browsers apply them.

`write_mirror` keeps a copy of the switches and the store's fixed ports in `<data>/local-access/state.json` (0600, atomic rename) for the egress proxy and the desktop app,
which re-read it when it changes. The model cannot write there: it is in the data folder, which the shell and the file tools refuse.
"""

from __future__ import annotations

import json
import os
import tempfile
import threading
from collections.abc import Callable, Iterable, Mapping
from dataclasses import dataclass, fields
from pathlib import Path

from .shell_limits import ShellLimits, limits_for

OWN_MAC_DEFAULT = True  # THE one constant: what a missing switch means (D2). A public release sets it to False.
CONFIG_KEY = "Margin.config"  # the prefs.json key the settings page keeps its whole config under (storage.constants.ts)
MIRROR_DIR = "local-access"
STATE_FILE = "state.json"
DESKTOP_PORTS_FILE = "desktop-ports.json"  # written by the desktop app: its proxy listener and, while a sign-in waits, the Google OAuth listener
PHOENIX_PORT = 6026  # the trace viewer the desktop app starts


@dataclass(frozen=True)
class OwnMac:
    """The six switches (UI keys in KEYS, in this order)."""

    browser_local: bool = False  # ownMacBrowserLocal
    shell_local: bool = False  # ownMacShellLocal
    shell_sockets: bool = False  # ownMacShellSockets
    shell_launch: bool = False  # ownMacShellLaunch
    shell_apple_events: bool = False  # ownMacShellAppleEvents
    shell_long_runs: bool = False  # ownMacShellLongRuns

    def limits(self) -> ShellLimits:
        return limits_for(self.shell_long_runs)

    def as_json(self) -> dict[str, bool]:
        return {f.name: getattr(self, f.name) for f in fields(self)}

    @property
    def shell_outside_sandbox(self) -> bool:
        """Can a command start a process OUTSIDE the sandbox (D10)? Then the file rules are best-effort, not a fence."""
        return self.shell_sockets or self.shell_launch or self.shell_apple_events


OFF = OwnMac()
KEYS = ("ownMacBrowserLocal", "ownMacShellLocal", "ownMacShellSockets", "ownMacShellLaunch", "ownMacShellAppleEvents", "ownMacShellLongRuns")


def _config(stored: Mapping[str, str]) -> Mapping[str, object] | None:
    """The settings page's config as an object, `{}` when there is none yet, None when it is there but is not an object (broken)."""
    raw = stored.get(CONFIG_KEY)
    if raw is None:
        return {}
    try:
        value = json.loads(raw)
    except ValueError:
        return None
    return value if isinstance(value, dict) else None


def own_mac_from(stored: Mapping[str, str]) -> OwnMac:
    """The switches from the settings file's contents (`Prefs.all()`)."""
    config = _config(stored)
    if config is None:
        return OFF  # a config that cannot be read says nothing: closed
    flags = []
    for key in KEYS:
        if key not in config:
            flags.append(OWN_MAC_DEFAULT)
            continue
        value = config[key]
        flags.append(value if isinstance(value, bool) else False)  # present but not a boolean: off
    return OwnMac(*flags)


def _port_list(raw: object) -> list[int]:
    if not isinstance(raw, dict):
        return []
    return [v for v in raw.values() if isinstance(v, int) and not isinstance(v, bool) and 0 < v < 65536]


def desktop_ports(folder: Path) -> list[int]:
    """The ports the desktop app says it listens on (`{proxy, oauth}`); [] when the file is missing or not what it should be."""
    try:
        return _port_list(json.loads((folder / DESKTOP_PORTS_FILE).read_text()))
    except (OSError, ValueError):
        return []


class LocalAccess:
    """Reads the switches and names Margin's own ports. One per store; `prefs` is None only in tests (then every switch is off)."""

    def __init__(self, read_prefs: Callable[[], Mapping[str, str]] | None, root: Path | None, static_ports: Iterable[int] = ()) -> None:
        self._read = read_prefs
        self.folder = root / MIRROR_DIR if root is not None else None
        self._static = frozenset(p for p in (*static_ports, PHOENIX_PORT) if 0 < p < 65536)
        self._lock = threading.Lock()
        self._written: str | None = None

    def own_mac(self) -> OwnMac:
        return own_mac_from(self._read()) if self._read is not None else OFF

    def ports(self) -> tuple[int, ...]:
        """Margin's own TCP ports: the app's, the model's, the trace viewer's and the desktop app's live ones. Refused on every local address, whatever a switch says."""
        live = desktop_ports(self.folder) if self.folder is not None else []
        return tuple(sorted(self._static | set(live)))

    def write_mirror(self) -> None:
        """Write state.json when it differs from the last write. Never raises: a mirror that cannot be written leaves the readers on their last copy or, with none, closed."""
        if self.folder is None:
            return
        text = json.dumps({"switches": self.own_mac().as_json(), "ports": sorted(self._static)}, sort_keys=True)  # the desktop's live ports are in its own file (desktop-ports.json)
        with self._lock:
            if text == self._written:
                return
            try:
                self.folder.mkdir(mode=0o700, parents=True, exist_ok=True)
                fd, tmp = tempfile.mkstemp(prefix=".state-", dir=self.folder)
                with os.fdopen(fd, "w") as f:
                    f.write(text)
                    f.flush()
                    os.fsync(f.fileno())
                os.chmod(tmp, 0o600)
                os.replace(tmp, self.folder / STATE_FILE)
            except OSError:
                return
            self._written = text
