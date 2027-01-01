"""'This is my own Mac': the switches that open the model's shell and browsers to local things (board C-422, docs/plans/local-access.md).

The six switches are keys inside `Margin.config`, the JSON the settings page keeps in prefs.json (prefs.py). They are READ HERE, per command, never cached
past a save, so a flip works on the next call without a restart (D8). Rules for a value (D2, fail closed):

- there is no settings file and none was ever set aside (a store that never ran): every switch takes `OWN_MAC_DEFAULT`;
- the file is broken, or was set aside as broken and nothing was saved since: every switch is OFF (a store that lost its settings does not come back with everything on);
- the file exists but has no `Margin.config` (it was removed, or never written): every switch is OFF;
- a config that has no such key (an install from before the switch existed): that switch takes `OWN_MAC_DEFAULT`;
- the value is exactly `true` or `false`: that is the answer;
- anything else (a string, a number, null, a broken config text): OFF.

`OWN_MAC_DEFAULT` is the ONE constant that decides what a fresh or upgraded install gets (the page has its twin in ui/apps/chat/src/lib/constants/own-mac.constants.ts: OWN_MAC_DEFAULT).
It is OFF (C-510): a new install, and an install that never saved a switch, gets none of them. A switch the person saved as true or false keeps that value.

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
from collections.abc import Iterable, Mapping
from dataclasses import dataclass, fields
from pathlib import Path

from .prefs import Prefs
from .shell_limits import ShellLimits, limits_for

OWN_MAC_DEFAULT = False  # THE one constant: what a missing switch means (D2). OFF for a new install (C-510): an install that never saved a switch gets none of them.
THIRD_PARTY_FRAMES_DEFAULT = False  # the seventh switch is a separate constant and is OFF by default: with it on a public iframe in a local tab runs where the local-reach key is (pinned by a test)
CONFIG_KEY = "Margin.config"  # the prefs.json key the settings page keeps its whole config under (storage.constants.ts)
MIRROR_DIR = "local-access"
STATE_FILE = "state.json"
DESKTOP_PORTS_FILE = "desktop-ports.json"  # written by the desktop app: its proxy listener and, while a sign-in waits, the Google OAuth listener
PHOENIX_PORT = 6026  # the trace viewer the desktop app starts
SEARXNG_PORT = 8888  # the local search engine Margin can start (Systems > Search)


@dataclass(frozen=True)
class OwnMac:
    """The seven switches (UI keys in KEYS, in this order)."""

    browser_local: bool = False  # ownMacBrowserLocal
    shell_local: bool = False  # ownMacShellLocal
    shell_sockets: bool = False  # ownMacShellSockets
    shell_launch: bool = False  # ownMacShellLaunch
    shell_apple_events: bool = False  # ownMacShellAppleEvents
    shell_long_runs: bool = False  # ownMacShellLongRuns
    third_party_frames: bool = False  # ownMacThirdPartyFrames (hidden browser: public frames may load in a local tab)

    def limits(self) -> ShellLimits:
        return limits_for(self.shell_long_runs)

    def as_json(self) -> dict[str, bool]:
        return {f.name: getattr(self, f.name) for f in fields(self)}

    @property
    def shell_outside_sandbox(self) -> bool:
        """Can a command start a process OUTSIDE the sandbox (D10)? Then the file rules are best-effort, not a fence."""
        return self.shell_sockets or self.shell_launch or self.shell_apple_events


OFF = OwnMac()
KEYS = ("ownMacBrowserLocal", "ownMacShellLocal", "ownMacShellSockets", "ownMacShellLaunch", "ownMacShellAppleEvents", "ownMacShellLongRuns", "ownMacThirdPartyFrames")


def default_for(key: str) -> bool:
    """What a missing key means: the third-party-frames switch has its own constant (off), every other switch `OWN_MAC_DEFAULT`."""
    return THIRD_PARTY_FRAMES_DEFAULT if key == "ownMacThirdPartyFrames" else OWN_MAC_DEFAULT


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


def own_mac_from(stored: Mapping[str, str], *, fresh: bool = False) -> OwnMac:
    """The switches from the settings file's contents (`Prefs.all()`). `fresh`: the store has no settings file at all (Prefs.status() == "fresh"): the default for every switch."""
    if fresh:
        return OwnMac(*(default_for(key) for key in KEYS))
    if CONFIG_KEY not in stored:
        return OFF  # a settings file with no config in it says nothing: closed
    config = _config(stored)
    if config is None:
        return OFF  # a config that cannot be read says nothing: closed
    flags = []
    for key in KEYS:
        if key not in config:
            flags.append(default_for(key))
            continue
        value = config[key]
        flags.append(value if isinstance(value, bool) else False)  # present but not a boolean: off
    return OwnMac(*flags)


def own_mac_for(prefs: Prefs) -> OwnMac:
    """The switches for a settings store: closed unless it is fresh or says otherwise (see the top of this file)."""
    stored, status = prefs.snapshot()
    if status == "corrupt":
        return OFF
    return own_mac_from(stored, fresh=status == "fresh")


def _port_list(raw: object) -> list[int]:
    if not isinstance(raw, dict):
        return []
    return [v for v in raw.values() if isinstance(v, int) and not isinstance(v, bool) and 0 < v < 65536]


def mirror_ports(folder: Path) -> list[int]:
    """The ports the store last wrote to the mirror (its helpers' random ones included); [] when there is none."""
    try:
        listed = json.loads((folder / STATE_FILE).read_text()).get("ports")
    except (OSError, ValueError, AttributeError):
        return []
    return [p for p in listed if isinstance(p, int) and not isinstance(p, bool) and 0 < p < 65536] if isinstance(listed, list) else []


def desktop_ports(folder: Path) -> list[int]:
    """The ports the desktop app says it listens on (`{proxy, oauth}`); [] when the file is missing or not what it should be."""
    try:
        return _port_list(json.loads((folder / DESKTOP_PORTS_FILE).read_text()))
    except (OSError, ValueError):
        return []


class LocalAccess:
    """Reads the switches and names Margin's own ports. One per store; `prefs` is None only in tests (then every switch is off)."""

    def __init__(self, prefs: Prefs | None, root: Path | None, static_ports: Iterable[int] = ()) -> None:
        self._prefs = prefs
        self.folder = root / MIRROR_DIR if root is not None else None
        self._static = frozenset(p for p in (*static_ports, PHOENIX_PORT, SEARXNG_PORT) if 0 < p < 65536)
        self._lock = threading.Lock()
        self._written: str | None = None
        self._dynamic: set[int] = set()  # ports of Margin's own helpers that start later (the summary model's random one)

    def own_mac(self) -> OwnMac:
        return own_mac_for(self._prefs) if self._prefs is not None else OFF

    def ports(self) -> tuple[int, ...]:
        """Margin's own TCP ports: the app's, the model's, the trace viewer's and the desktop app's live ones. Refused on every local address, whatever a switch says."""
        live = desktop_ports(self.folder) if self.folder is not None else []
        return tuple(sorted(self._static | self._dynamic | set(live)))

    def add_port(self, port: int) -> None:
        """One more of Margin's own ports (a helper picked a free one). Written to the mirror at once, so the proxies and the browsers refuse it too."""
        if 0 < port < 65536:
            self._dynamic.add(port)
            self.write_mirror()

    def write_mirror(self) -> None:
        """Write state.json when it differs from the last write. Never raises: a mirror that cannot be written leaves the readers on their last copy or, with none, closed."""
        if self.folder is None:
            return
        text = json.dumps({"switches": self.own_mac().as_json(), "ports": sorted(self._static | self._dynamic)}, sort_keys=True)  # the desktop's live ports are in its own file (desktop-ports.json)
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
