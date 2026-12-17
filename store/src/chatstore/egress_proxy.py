"""The only way out of the sandbox: a small proxy that refuses to reach anything private.

The sandbox container sits on a Docker network with no route out (not to the internet, not to the Mac that
runs it). This proxy sits on that network and on a normal one, and forwards for the sandbox. It exists so
`pip install` and `git clone` work without giving the sandbox a way to your Mac or your other containers.

The rules (decide()), applied to every request, before anything is connected:
  - only ports 80 and 443;
  - the name is looked up HERE and every address it gives must be a public internet address (never
    private, loopback, link-local, carrier-grade NAT, the Mac's special addresses, cloud metadata). One bad
    address among several refuses the whole request, and the connection goes to the address that was
    checked, not to the name again (so the answer cannot change between the check and the connection);
  - in "allowlist" mode (the default) the name must also be a listed site or a sub-domain of one.
It speaks CONNECT (https) and plain http. It is a standalone file with no imports from this package, so it
can be copied into a container: python3 egress_proxy.py   (PROXY_MODE, PROXY_ALLOW, PROXY_PORT, PROXY_BIND from the environment; the desktop app runs it on 127.0.0.1 for its visible browser)

With PROXY_LOCAL_DIR set (the desktop app's visible browser, board C-422), the proxy also reaches LOCAL addresses (egress_local.py), but only while the
"Let the browsers open local addresses" switch is on in that folder's state.json (read again whenever the file changes, a broken file means off), only for
a host WRITTEN as local (never a name that resolves to one), on any port except Margin's own, and never the ranges egress_local.never names. Without it
(the sandbox machine's proxy) nothing local is ever reached. The page-by-page rule (a public page never reaches local) is the desktop app's: this is its second line.
"""

from __future__ import annotations

import asyncio
import base64
import hmac
import ipaddress
import os
import re
import socket
import sys
from collections.abc import Awaitable, Callable
from urllib.parse import unquote, urlsplit
from functools import cache
from typing import TYPE_CHECKING

if TYPE_CHECKING:
    from egress_local import LocalState


@cache
def _rules():
    """egress_local.py, the file beside this one. It is loaded only when something asks for local addresses: the sandbox machine's proxy never does, and a container made before
    that file existed has this file alone, so it must still start."""
    try:
        from . import egress_local as module
    except ImportError:  # run as a script (python3 egress_proxy.py)
        import egress_local as module
    return module

DEFAULT_ALLOW = (
    "pypi.org", "files.pythonhosted.org", "registry.npmjs.org", "github.com", "codeload.github.com",
    "raw.githubusercontent.com", "objects.githubusercontent.com", "deb.debian.org", "security.debian.org",
    "crates.io", "static.crates.io", "index.crates.io", "proxy.golang.org", "sum.golang.org",
)
# IPv6 ranges that are not the public internet (the standard library calls some of them global)
DENIED_V6 = [ipaddress.ip_network(n) for n in ("::/128", "::1/128", "fe80::/10", "fec0::/10", "fc00::/7", "ff00::/8", "100::/64")]
PORTS = {80, 443}
MAX_CONNECTIONS = 64
IDLE_SECONDS = 300
# addresses the standard library calls "global" that still must not be reached from the sandbox
EXTRA_DENIED = [ipaddress.ip_network(n) for n in ("0.250.250.0/24", "198.18.0.0/15", "192.0.0.0/24", "100.64.0.0/10")]


class Refused(Exception):
    pass


def is_public(ip: str) -> bool:
    try:
        address = ipaddress.ip_address(ip.split("%")[0])
    except ValueError:
        return False
    if address.version == 6:
        embedded = embedded_ipv4(address)
        if embedded is not None:
            address = embedded  # judge the IPv4 address that is hidden inside
        elif any(address in net for net in DENIED_V6):
            return False
    return address.is_global and not any(address in net for net in EXTRA_DENIED)


def embedded_ipv4(address: ipaddress.IPv6Address) -> ipaddress.IPv4Address | None:
    """The IPv4 address an IPv6 one carries: ::ffff:a.b.c.d (mapped), ::a.b.c.d (compatible), 64:ff9b::a.b.c.d (NAT64),
    2002:aabb:ccdd:: (6to4). A name that resolves to one of these must be judged by the IPv4 address inside."""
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


def allowed_name(host: str, allow: tuple[str, ...]) -> bool:
    host = host.lower().rstrip(".")
    return any(host == site or host.endswith("." + site) for site in allow)


Resolver = Callable[[str, int], Awaitable[list[str]]]


FIXED_PORTS = frozenset({8123, 8124, 6026, 8888})  # the app, the store, the trace viewer, SearXNG: refused on every local address even when no mirror lists them (the summary model's random port comes in the mirror)


def split_authority(authority: str) -> tuple[str, str]:
    """(host, port text) of `host`, `host:port`, `[v6]` or `[v6]:port`, without any `user@` in front."""
    authority = authority.rpartition("@")[2]
    if authority.startswith("["):
        host, _, rest = authority[1:].partition("]")
        return host, rest[1:] if rest.startswith(":") else ""
    host, _, port = authority.partition(":")
    return host, port


class LocalPolicy:
    """What lets the proxy reach local addresses: the live switch, the ports that never open (Margin's own, in the mirror folder, and this proxy's own listener), who may ask, and where
    loopback is. `secret`: only a client that sends it (Proxy-Authorization, the password) may reach local addresses (the hidden browser's chat contexts; its scheduled
    jobs and the sandbox machine send none). `gateway`: a container cannot reach the Mac's own loopback by that name, so 127.0.0.1 and ::1 become this host name's address
    (Docker's host-gateway, `margin-mac`); other local addresses (the LAN) go straight."""

    def __init__(self, state: LocalState, own_port: int = 0, secret: str = "", gateway: str = "") -> None:
        self.state, self.own_port, self.secret, self.gateway = state, own_port, secret, gateway

    def ports(self) -> frozenset[int]:
        return FIXED_PORTS | self.state.ports() | ({self.own_port} if self.own_port else frozenset())

    def permits(self, authorization: str) -> bool:
        """May the client that sent this Proxy-Authorization header (Basic user:password, or empty) reach local addresses?"""
        if not self.secret:
            return True
        kind, _, token = authorization.strip().partition(" ")
        if kind.lower() != "basic":
            return False
        try:
            _, _, password = base64.b64decode(token.strip()).decode("utf-8", "replace").partition(":")
        except ValueError:
            return False
        return hmac.compare_digest(password.encode(), self.secret.encode())

    def reach(self, addresses: list[str]) -> list[str]:
        """`addresses` as this proxy must connect: a loopback address becomes the gateway's (once), when there is a gateway."""
        if not self.gateway:
            return addresses
        try:
            host = socket.gethostbyname(self.gateway)
        except OSError:
            raise Refused(f"the Mac's address ({self.gateway}) cannot be looked up from here") from None
        out: list[str] = []
        for a in addresses:
            mapped = host if _rules().classify(a) == _rules().LOCAL and ipaddress.ip_address(a.split("%")[0]).is_loopback else a
            if mapped not in out:
                out.append(mapped)
        return out


async def _local_addresses(host: str, port: int, resolve: Resolver, local: LocalPolicy) -> list[str]:
    """The addresses to try for a host WRITTEN as local, or Refused. The caller has already refused `never`."""
    if not local.state.browser_local():
        raise Refused(f"{host} is a local address, and local addresses are off")
    if port in local.ports():
        raise Refused(f"port {port} is one of Margin's own ports: it never opens, whatever the settings say")
    if not 0 < port < 65536:
        raise Refused(f"port {port} is not a port")
    direct = _rules().local_addresses(host)
    if direct is not None:
        return direct
    found = await resolve(host, port)  # a .local name: every answer must be local, or it is refused
    if not found:
        raise Refused(f"{host} did not resolve")
    for a in found:
        if _rules().classify(a) != _rules().LOCAL:
            raise Refused(f"{host} is a name that points at {a}, which is not a local address: use localhost, an IP address or a .local name")
    return found


async def decide_all(host: str, port: int, mode: str, allow: tuple[str, ...], resolve: Resolver, local: LocalPolicy | None = None) -> list[str]:
    """The addresses to try, in order, or Refused. `resolve` turns a name into its addresses. With `local` (PROXY_LOCAL_DIR), a host written as local may be reached while its switch is on."""
    host = host.strip("[]").rstrip(".")
    if not host:
        raise Refused("no host")
    if local is not None:
        kind = _rules().classify(host)
        if kind == _rules().NEVER:
            raise Refused(f"{host} is one of the addresses that never open here (cloud metadata, link-local, shared network, reserved)")
        if kind in (_rules().LOCAL, _rules().LOCAL_NAME):
            return local.reach(await _local_addresses(host, port, resolve, local))
    if port not in PORTS:
        raise Refused(f"port {port} is not allowed (only 80 and 443)")
    try:
        ipaddress.ip_address(host.split("%")[0])
        literal = True
    except ValueError:
        literal = False
    if mode != "open" and not literal and not allowed_name(host, allow):
        raise Refused(f"{host} is not on the allowed list")
    if mode != "open" and literal:
        raise Refused("only names on the allowed list, not raw addresses")
    addresses = [host] if literal else await resolve(host, port)
    if not addresses:
        raise Refused(f"{host} did not resolve")
    for a in addresses:
        if not is_public(a):
            if local is not None and _rules().classify(a) == _rules().LOCAL:
                raise Refused(f"{host} is a name that points at a local address ({a}): use localhost, an IP address or a .local name")
            raise Refused(f"{host} points at {a}, which is not a public internet address")
    return addresses


async def decide(host: str, port: int, mode: str, allow: tuple[str, ...], resolve: Resolver, local: LocalPolicy | None = None) -> str:
    """The first address of `decide_all`."""
    return (await decide_all(host, port, mode, allow, resolve, local))[0]


async def system_resolver(host: str, port: int) -> list[str]:
    infos = await asyncio.get_running_loop().getaddrinfo(host, port, type=socket.SOCK_STREAM)
    return list(dict.fromkeys(str(i[4][0]) for i in infos))


REDIRECTS = (301, 302, 303, 307, 308)  # the only statuses a browser follows
BARE_ENDING = re.compile(rb"(?<!\r)\n|\r(?!\n)")  # a line ending that is not CRLF: a browser ends a head at \n\r\n or \n\n too, so the proxy and the browser could read different heads
RELATIVE_LOCATION = re.compile(r"/(?!/)[A-Za-z0-9._~!$&'()*+,;=:@%/?#-]*|/")  # a bare same-host path: no `//` start, no backslash, no scheme, no space, no control character
MAX_INTERIM = 8
STATUS_LINE = re.compile(rb"HTTP/1\.[01] [0-9]{3}( [^\r\n\x00]*)?\r\n")  # the ONLY first line of a response the proxy accepts, from byte 0: a browser skips junk before `HTTP/` and reads other spellings, so anything else is refused
MAX_HEAD_LINES = 200


class HeadRefused(Exception):
    """The upstream's response head is not one the proxy can read exactly the way a browser would."""


def _blocked(why: str) -> bytes:
    body = f"blocked by the sandbox proxy: {why}\n".encode()
    return b"HTTP/1.1 403 Forbidden\r\nContent-Type: text/plain\r\nConnection: close\r\nContent-Length: " + str(len(body)).encode() + b"\r\n\r\n" + body


def target_host(value: str, base_host: str) -> str | None:
    """The host a browser would follow `Location: value` to, read the way a browser reads it (WHATWG): a backslash is a slash, tab, CR and LF vanish, leading and trailing controls and space
    are trimmed, `//host`, `///host` and `http:///host` all name `host`, userinfo and port are dropped, the host is percent-decoded and folded. None when the value is not unambiguously
    a relative or an absolute http(s) URL (a scheme with no `//`, another scheme, an empty host): the caller refuses."""
    text = "".join(c for c in value.replace("\\", "/") if c not in "\t\r\n").strip("".join(chr(i) for i in range(0x21)))
    if not text:
        return None
    match = re.match(r"^([A-Za-z][A-Za-z0-9+.-]*):", text)
    if match:
        if match.group(1).lower() not in ("http", "https"):
            return None
        rest = text[match.end():]
        if not rest.startswith("/"):
            return None  # `http:host/x` is relative to a base of the same scheme in a browser: ambiguous, so refused
        authority_text = rest
    elif text.startswith("//"):
        authority_text = text
    else:
        return base_host  # a path, query or fragment: the same host
    authority = re.split(r"[/?#]", authority_text.lstrip("/"), maxsplit=1)[0].rpartition("@")[2]
    host = split_authority(authority)[0]
    host = unquote(host).strip()
    return host or None


def location_is_same_host(value: str, request_url: str) -> bool:
    """A Location the proxy can be SURE stays on the host that was asked: a strict relative path, or an absolute `http://` URL whose host and port are byte-identical to the request's own."""
    if RELATIVE_LOCATION.fullmatch(value):
        return True
    own = urlsplit(request_url).netloc.rpartition("@")[2]
    prefix = f"http://{own}"
    return bool(own) and value.startswith(prefix) and (value == prefix or RELATIVE_LOCATION.fullmatch(value[len(prefix):]) is not None)


def inspect_head(head: bytes, request_url: str) -> bytes | None:
    """For a client that may reach local addresses: the 403 that replaces this FINAL response head, or None to let it through. Playwright never shows the browser's guard a redirect hop, so the
    proxy decides here whether a redirect goes BETWEEN a local and a public address, and fails closed on anything it cannot read the way a browser does (a folded line, a header name with
    whitespace, a second Location, a control character, a Location that is not an unambiguous URL)."""
    if BARE_ENDING.search(head):
        return _blocked("a response head with a line ending that is not CRLF")  # (the whole head up to its CRLF end is scanned: a browser might end it earlier and read another one)
    lines = head.split(b"\r\n")
    if STATUS_LINE.fullmatch(lines[0] + b"\r\n") is None:
        return _blocked("a response whose status line is not exactly HTTP/1.x and three digits")
    if any(line[:1] in (b" ", b"\t") for line in lines[1:]):
        return _blocked("a response with a folded header line")
    parts = lines[0].split(b" ", 2)
    if len(parts) < 2 or not parts[1].isdigit():
        return _blocked("a response whose status line cannot be read")
    status = int(parts[1])
    if not 300 <= status < 400:
        return None
    locations: list[bytes] = []
    for line in lines[1:]:
        name, colon, value = line.partition(b":")
        if not colon or not re.fullmatch(rb"[!#$%&'*+\-.^_`|~0-9A-Za-z]+", name):
            return _blocked("a redirect with a header line that cannot be read")  # whitespace or a control character in a header name, or no colon at all
        if name.lower() == b"location":
            locations.append(value)
    if status == 304 and not locations:
        return None  # a conditional request's answer: not a redirect
    if status not in REDIRECTS:
        return _blocked("a 3xx response that is not a redirect a browser follows")
    if len(locations) != 1:
        return _blocked("a redirect with no Location or more than one")
    raw = locations[0].strip(b" \t")
    if not raw or any(c < 0x20 or c == 0x7F for c in raw):
        return _blocked("a redirect whose Location is empty or has a control character")
    if not raw.isascii() or not location_is_same_host(raw.decode("ascii"), request_url):
        return _blocked("a redirect that is not a plain path or an address on the same host and port")  # the structural rule: nothing to misread
    rules = _rules()
    base = urlsplit(request_url).hostname or ""
    host = target_host(raw.decode("ascii"), base)
    if host is None:
        return _blocked("a redirect whose Location is not an unambiguous address")
    here, there = rules.classify(base), rules.classify(host)
    local = (rules.LOCAL, rules.LOCAL_NAME)
    if (here in local) == (there in local) and there != rules.NEVER:
        return None
    return _blocked("a redirect between a local and a public address")


def final_head(head: bytes) -> bytes:
    """The head as it goes on: `Connection: close`, and nothing that says otherwise, so the browser cannot reuse this connection for a second response nobody checked."""
    kept = [line for line in head.split(b"\r\n") if not line.lower().startswith((b"connection:", b"keep-alive:"))]
    return b"\r\n".join(kept) + b"\r\nConnection: close\r\n\r\n"


async def read_head(reader: asyncio.StreamReader) -> bytes:
    """One response head, line by line, ending at the blank line, as bytes that end `\\r\\n\\r\\n`. A line that ends in a bare LF (or at the end of the stream, or is too long, or too many) raises
    `HeadRefused` at once, so a bare-LF upstream gets its 403 now and not after the idle timeout."""
    head = b""
    for _ in range(MAX_HEAD_LINES):
        try:
            line = await asyncio.wait_for(reader.readline(), IDLE_SECONDS)
        except ValueError:
            raise HeadRefused("a response head line that is too long") from None
        if not line.endswith(b"\r\n"):
            raise HeadRefused("a response head with a line ending that is not CRLF" if line.endswith(b"\n") else "a response head that ends before it is complete")
        head += line
        if not head.startswith(b"HTTP/") or (len(head) == len(line) and STATUS_LINE.match(line) is None):
            raise HeadRefused("a response whose status line is not exactly HTTP/1.x and three digits")
        if line == b"\r\n":
            if BARE_ENDING.search(head):
                raise HeadRefused("a response head with a line ending that is not CRLF")
            return head
    raise HeadRefused("a response head with too many lines")


async def refuse(writer: asyncio.StreamWriter, why: str) -> None:
    print(f"DENY  {why}", flush=True)
    writer.write(_blocked(why))
    try:
        await writer.drain()
    except (ConnectionError, OSError):
        pass
    finally:
        writer.close()


async def pipe_response(reader: asyncio.StreamReader, writer: asyncio.StreamWriter, request_url: str) -> None:
    """`pipe`, except that the response is checked first: every 1xx head (Early Hints, Continue) is passed on and never trusted, the FINAL head is judged by `inspect_head`, and the
    connection ends after that one response. Every head, interim or final, must begin with an exact status line at byte 0; whatever the proxy cannot read that way gets a 403 and a close."""
    try:
        for _ in range(MAX_INTERIM):
            raw_head = await read_head(reader)
            head = raw_head[:-4]
            status_line = head.split(b"\r\n", 1)[0].split(b" ", 2)
            interim = 100 <= int(status_line[1]) < 200 and int(status_line[1]) != 101
            if not interim:
                break
            writer.write(head + b"\r\n\r\n")
        else:
            await refuse(writer, "too many interim responses")
            return
    except HeadRefused as why:
        await refuse(writer, str(why))
        return
    except (asyncio.TimeoutError, asyncio.IncompleteReadError, asyncio.LimitOverrunError, ConnectionError, OSError):
        await refuse(writer, "a response head that did not arrive")
        return
    refusal = inspect_head(head, request_url)
    if refusal is not None:
        writer.write(refusal)
        try:
            await writer.drain()
        finally:
            writer.close()
        return
    status_line = head.split(b"\r\n", 1)[0].split(b" ", 2)
    writer.write(head + b"\r\n\r\n" if status_line[1:2] == [b"101"] else final_head(head))  # (a protocol upgrade keeps its own Connection header)
    await pipe(reader, writer)


async def pipe(reader: asyncio.StreamReader, writer: asyncio.StreamWriter) -> None:
    try:
        while data := await asyncio.wait_for(reader.read(65536), IDLE_SECONDS):
            writer.write(data)
            await writer.drain()
    except (asyncio.TimeoutError, ConnectionError, OSError):
        pass
    finally:
        try:
            writer.close()
        except OSError:
            pass


def deny(writer: asyncio.StreamWriter, why: str) -> None:
    body = f"blocked by the sandbox proxy: {why}\n".encode()
    writer.write(b"HTTP/1.1 403 Forbidden\r\nContent-Type: text/plain\r\nConnection: close\r\nContent-Length: " + str(len(body)).encode() + b"\r\n\r\n" + body)


class Proxy:
    def __init__(self, mode: str, allow: tuple[str, ...], resolve: Resolver = system_resolver, local: LocalPolicy | None = None) -> None:
        self.mode, self.allow, self.resolve, self.local = mode, allow, resolve, local
        self.active = 0

    async def handle(self, reader: asyncio.StreamReader, writer: asyncio.StreamWriter) -> None:
        if self.active >= MAX_CONNECTIONS:
            deny(writer, "too many connections")
            writer.close()
            return
        self.active += 1
        try:
            head = await asyncio.wait_for(reader.readuntil(b"\r\n\r\n"), 30)
            first, _, rest = head.partition(b"\r\n")
            parts = first.decode("latin-1").split(" ")
            if len(parts) != 3:
                raise Refused("not an HTTP proxy request")
            method, target, version = parts
            request_url = ""
            if method.upper() == "CONNECT":
                host, _, port_text = target.rpartition(":")
                upstream_request = None
                port = int(port_text) if port_text.isdigit() else 0
            else:
                if not target.lower().startswith("http://"):
                    raise Refused("only http:// and CONNECT")
                authority, _, path = target[7:].partition("/")
                host, port_text = split_authority(authority)
                port = int(port_text) if port_text.isdigit() else 80
                headers = b"\r\n".join(l for l in rest.split(b"\r\n") if l and not l.lower().startswith(b"proxy-"))
                upstream_request = f"{method} /{path} {version}\r\n".encode("latin-1") + headers + b"\r\n\r\n"
                request_url = f"http://{authority.rpartition('@')[2]}/{path}"
            auth = next((l.split(b":", 1)[1].strip().decode("latin-1") for l in rest.split(b"\r\n") if l.lower().startswith(b"proxy-authorization:")), "")
            if self.local is not None and self.local.secret and not auth:  # a browser sends credentials only after it is asked for them
                writer.write(b'HTTP/1.1 407 Proxy Authentication Required\r\nProxy-Authenticate: Basic realm="margin"\r\nConnection: close\r\nContent-Length: 0\r\n\r\n')
                return
            local = self.local if self.local is not None and self.local.permits(auth) else None  # a client with other credentials is the strict proxy
            if method.upper() == "CONNECT" and not any(l.lower().startswith(b"user-agent:") for l in rest.split(b"\r\n")):
                local = None  # a page's own connections carry a User-Agent; WebRTC's TURN-over-TCP socket never does (Chromium 140: only Host and Proxy-Connection), so it is the strict proxy
            if upstream_request is not None and local is not None:  # a client that may reach local addresses: one request per connection, so its response is checked (refuse_redirect), not piped blind
                kept = b"\r\n".join(l for l in upstream_request[:-4].split(b"\r\n") if not l.lower().startswith(b"connection:"))
                upstream_request = kept + b"\r\nConnection: close\r\n\r\n"
            candidates = await decide_all(host, port, self.mode, self.allow, self.resolve, local)
            address, failure = candidates[0], None
            for address in candidates:  # `localhost` may listen on 127.0.0.1 or ::1: try each checked address in turn, never the name again
                try:
                    up_reader, up_writer = await asyncio.wait_for(asyncio.open_connection(address, port), 20)
                    break
                except (asyncio.TimeoutError, ConnectionError, OSError) as error:
                    failure = error
            else:
                raise failure or OSError("could not connect")
            if upstream_request is None:
                writer.write(b"HTTP/1.1 200 Connection established\r\n\r\n")
                await writer.drain()
            else:
                up_writer.write(upstream_request)
            print(f"allow {method} {host}:{port} -> {address}", flush=True)
            await asyncio.gather(pipe(reader, up_writer), pipe_response(up_reader, writer, request_url) if upstream_request is not None and local is not None else pipe(up_reader, writer))
        except Refused as why:
            print(f"DENY  {why}", flush=True)
            deny(writer, str(why))
        except (asyncio.TimeoutError, asyncio.IncompleteReadError, asyncio.LimitOverrunError, ConnectionError, OSError, ValueError) as error:
            print(f"error {type(error).__name__}: {error}", flush=True)
        finally:
            self.active -= 1
            try:
                await writer.drain()
            except (ConnectionError, OSError):
                pass
            try:
                writer.close()
            except OSError:
                pass


async def serve(port: int, mode: str, allow: tuple[str, ...], bind: str = "0.0.0.0", local_dir: str = "", secret: str = "", gateway: str = "") -> None:
    proxy = Proxy(mode, allow, local=LocalPolicy(_rules().LocalState(local_dir), port, secret, gateway) if local_dir else None)
    server = await asyncio.start_server(proxy.handle, bind, port)
    print(f"sandbox proxy on :{port} mode={mode} allow={len(allow)} sites", flush=True)
    async with server:
        await server.serve_forever()


if __name__ == "__main__":
    allow = tuple(s.strip().lower() for s in os.environ.get("PROXY_ALLOW", ",".join(DEFAULT_ALLOW)).split(",") if s.strip())
    mode = os.environ.get("PROXY_MODE", "allowlist")
    if mode not in ("allowlist", "open"):
        sys.exit("PROXY_MODE must be allowlist or open")
    asyncio.run(serve(int(os.environ.get("PROXY_PORT", "3128")), mode, allow, os.environ.get("PROXY_BIND", "0.0.0.0"), os.environ.get("PROXY_LOCAL_DIR", ""), os.environ.get("PROXY_LOCAL_SECRET", ""), os.environ.get("PROXY_GATEWAY", "")))
