"""Which addresses are LOCAL, and the live switch that lets the browsers reach them (board C-422, docs/plans/local-access.md D3, D4, D8).

Standalone, like egress_proxy.py (it is copied into a container beside it): no imports from this package, only the standard library.

An address is judged by how it is WRITTEN, never by what a name resolves to (the DNS-rebinding rule, D4):

- `public`: a global IP literal, or any name that is not one of the local forms below. A public name is resolved by the proxy and every address must be public;
  a name that resolves to a local address stays refused, so `evil.com` rebinding to 127.0.0.1 gets nothing.
- `local`: a loopback literal or `localhost`/`*.localhost` (never sent to DNS), or an RFC 1918 or unique-local (`fc00::/7`) literal.
- `local-name`: a `*.local` name. It is resolved, and every address must be loopback, RFC 1918 or unique-local; one public answer refuses it.
- `never`: link-local (cloud metadata 169.254.169.254, fe80::/10, fd00:ec2::/32), shared address space 100.64/10 (Tailscale, NetBird), 0.0.0.0 and `::` (macOS routes them to
  localhost), the Mac's special ranges (0.250.250.0/24, 198.18/15, 192.0.0/24), multicast and reserved. No switch opens these.

Numeric hosts are parsed like a browser does (`127.1`, `0x7f.1`, `0177.0.0.1`, `2130706433`, `[::1]`, `::ffff:127.0.0.1`, `localhost.`), and full-width letters are folded.
Margin's own ports are not decided here (the caller refuses them on every local address). `LocalState` reads the switch from the mirror the store writes (local_access.py).
"""

from __future__ import annotations

import ipaddress
import json
import os
import re
import socket
import unicodedata

PUBLIC, LOCAL, LOCAL_NAME, NEVER = "public", "local", "local-name", "never"
NEVER_V4 = [ipaddress.ip_network(n) for n in ("0.0.0.0/8", "100.64.0.0/10", "169.254.0.0/16", "192.0.0.0/24", "198.18.0.0/15", "0.250.250.0/24", "224.0.0.0/3")]
NEVER_V6 = [ipaddress.ip_network(n) for n in ("::/128", "fe80::/10", "fec0::/10", "fd00:ec2::/32", "ff00::/8", "100::/64")]
LOCAL_V4 = [ipaddress.ip_network(n) for n in ("127.0.0.0/8", "10.0.0.0/8", "172.16.0.0/12", "192.168.0.0/16")]
LOCAL_V6 = [ipaddress.ip_network(n) for n in ("::1/128", "fc00::/7")]
NUMERIC = re.compile(r"^[0-9a-fA-FxX.]+$")
STATE_FILE, DESKTOP_PORTS_FILE = "state.json", "desktop-ports.json"


def _embedded_v4(address: ipaddress.IPv6Address) -> ipaddress.IPv4Address | None:
    """The IPv4 address an IPv6 one carries: mapped ::ffff:a.b.c.d, compatible ::a.b.c.d, NAT64 64:ff9b::a.b.c.d, 6to4 2002:aabb:ccdd::."""
    if address.ipv4_mapped is not None:
        return address.ipv4_mapped
    value = int(address)
    if value >> 32 == 0 and value > 1:
        return ipaddress.IPv4Address(value & 0xFFFFFFFF)
    if value >> 32 == 0x0064FF9B0000000000000000:
        return ipaddress.IPv4Address(value & 0xFFFFFFFF)
    if value >> 112 == 0x2002:
        return ipaddress.IPv4Address((value >> 80) & 0xFFFFFFFF)
    return None


def classify_ip(address: ipaddress.IPv4Address | ipaddress.IPv6Address) -> str:
    """public, local or never for one address. Anything that is not clearly public or local is never."""
    if isinstance(address, ipaddress.IPv6Address):
        inner = _embedded_v4(address)
        if inner is not None:
            return classify_ip(inner)
        if any(address in n for n in NEVER_V6):
            return NEVER
        if any(address in n for n in LOCAL_V6):
            return LOCAL
        return PUBLIC if address.is_global else NEVER
    if any(address in n for n in NEVER_V4):
        return NEVER
    if any(address in n for n in LOCAL_V4):
        return LOCAL
    return PUBLIC if address.is_global else NEVER


def _literal(host: str) -> ipaddress.IPv4Address | ipaddress.IPv6Address | None:
    """`host` as an IP address if it is written as one (any browser spelling), else None."""
    bare = host.split("%")[0]
    try:
        return ipaddress.ip_address(bare)
    except ValueError:
        pass
    if NUMERIC.match(bare):
        try:
            return ipaddress.IPv4Address(socket.inet_aton(bare))
        except OSError:
            return None
    return None


def normalize(host: str) -> str:
    """The host as the classifier reads it: full-width letters folded, brackets and the trailing dot dropped, lower case."""
    return unicodedata.normalize("NFKC", host).strip().strip("[]").rstrip(".").lower()


def canonical(host: str) -> str:
    """The host as a browser's URL parser would hand it on: a numeric spelling (`127.1`, `0x7f.1`, `2130706433`) becomes the dotted address, a name is folded and loses its dot."""
    host = normalize(host)
    address = _literal(host)
    return str(address) if address is not None and "%" not in host else host


def classify(host: str) -> str:
    """public, local, local-name or never, by how `host` is written."""
    host = normalize(host)
    if not host:
        return NEVER
    address = _literal(host)
    if address is not None:
        return classify_ip(address)
    if host == "localhost" or host.endswith(".localhost"):
        return LOCAL
    if host.endswith(".local"):
        return LOCAL_NAME
    return PUBLIC


def is_loopback_name(host: str) -> bool:
    host = normalize(host)
    return host == "localhost" or host.endswith(".localhost")


def local_addresses(host: str) -> list[str] | None:
    """Where a `local` host connects: the literal itself, or both loopbacks for `localhost` (a dev server may listen on either). None for a host that is not `local`."""
    if classify(host) != LOCAL:
        return None
    if is_loopback_name(host):
        return ["127.0.0.1", "::1"]
    address = _literal(normalize(host))
    return [str(address)] if address is not None else None


class LocalState:
    """The switch and the ports from the mirror folder (`PROXY_LOCAL_DIR`), re-read when a file's mtime changes. A missing, half-written or odd file means OFF and no extra ports."""

    def __init__(self, folder: str) -> None:
        self.folder = folder
        self._seen: dict[str, tuple[int, object]] = {}

    def _read(self, name: str) -> object:
        path = os.path.join(self.folder, name)
        try:
            stamp = os.stat(path).st_mtime_ns
        except OSError:
            self._seen.pop(name, None)
            return None
        cached = self._seen.get(name)
        if cached is not None and cached[0] == stamp:
            return cached[1]
        try:
            with open(path) as f:
                value: object = json.load(f)
        except (OSError, ValueError):
            return None  # (not cached: the next call tries again)
        self._seen[name] = (stamp, value)
        return value

    def browser_local(self) -> bool:
        state = self._read(STATE_FILE)
        switches = state.get("switches") if isinstance(state, dict) else None
        return isinstance(switches, dict) and switches.get("browser_local") is True

    def third_party_frames(self) -> bool:
        """The seventh switch (hidden browser): may a PUBLIC frame load in a local tab? Off unless the mirror says exactly true."""
        state = self._read(STATE_FILE)
        switches = state.get("switches") if isinstance(state, dict) else None
        return isinstance(switches, dict) and switches.get("third_party_frames") is True

    def ports(self) -> frozenset[int]:
        found: set[int] = set()
        state = self._read(STATE_FILE)
        listed = state.get("ports") if isinstance(state, dict) else None
        desktop = self._read(DESKTOP_PORTS_FILE)
        values = [*(listed if isinstance(listed, list) else []), *(desktop.values() if isinstance(desktop, dict) else [])]
        for v in values:
            if isinstance(v, int) and not isinstance(v, bool) and 0 < v < 65536:
                found.add(v)
        return frozenset(found)
