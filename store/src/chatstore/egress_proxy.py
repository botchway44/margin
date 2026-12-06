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
can be copied into a container: python3 egress_proxy.py   (PROXY_MODE, PROXY_ALLOW, PROXY_PORT from the environment)
"""

from __future__ import annotations

import asyncio
import ipaddress
import os
import socket
import sys
from collections.abc import Awaitable, Callable

DEFAULT_ALLOW = (
    "pypi.org", "files.pythonhosted.org", "registry.npmjs.org", "github.com", "codeload.github.com",
    "raw.githubusercontent.com", "objects.githubusercontent.com", "deb.debian.org", "security.debian.org",
    "crates.io", "static.crates.io", "index.crates.io", "proxy.golang.org", "sum.golang.org",
)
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
    if address.version == 6 and address.ipv4_mapped is not None:
        address = address.ipv4_mapped
    return address.is_global and not any(address in net for net in EXTRA_DENIED)


def allowed_name(host: str, allow: tuple[str, ...]) -> bool:
    host = host.lower().rstrip(".")
    return any(host == site or host.endswith("." + site) for site in allow)


Resolver = Callable[[str, int], Awaitable[list[str]]]


async def decide(host: str, port: int, mode: str, allow: tuple[str, ...], resolve: Resolver) -> str:
    """The address to connect to, or Refused. `resolve` turns a name into its addresses."""
    if port not in PORTS:
        raise Refused(f"port {port} is not allowed (only 80 and 443)")
    host = host.strip("[]").rstrip(".")
    if not host:
        raise Refused("no host")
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
            raise Refused(f"{host} points at {a}, which is not a public internet address")
    return addresses[0]


async def system_resolver(host: str, port: int) -> list[str]:
    infos = await asyncio.get_running_loop().getaddrinfo(host, port, type=socket.SOCK_STREAM)
    return list(dict.fromkeys(i[4][0] for i in infos))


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
    def __init__(self, mode: str, allow: tuple[str, ...], resolve: Resolver = system_resolver) -> None:
        self.mode, self.allow, self.resolve = mode, allow, resolve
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
            if method.upper() == "CONNECT":
                host, _, port_text = target.rpartition(":")
                upstream_request = None
                port = int(port_text) if port_text.isdigit() else 0
            else:
                if not target.lower().startswith("http://"):
                    raise Refused("only http:// and CONNECT")
                authority, _, path = target[7:].partition("/")
                host, _, port_text = authority.partition(":")
                port = int(port_text) if port_text else 80
                headers = b"\r\n".join(l for l in rest.split(b"\r\n") if l and not l.lower().startswith(b"proxy-"))
                upstream_request = f"{method} /{path} {version}\r\n".encode("latin-1") + headers + b"\r\n\r\n"
            address = await decide(host, port, self.mode, self.allow, self.resolve)
            up_reader, up_writer = await asyncio.wait_for(asyncio.open_connection(address, port), 20)
            if upstream_request is None:
                writer.write(b"HTTP/1.1 200 Connection established\r\n\r\n")
                await writer.drain()
            else:
                up_writer.write(upstream_request)
            print(f"allow {method} {host}:{port} -> {address}", flush=True)
            await asyncio.gather(pipe(reader, up_writer), pipe(up_reader, writer))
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


async def serve(port: int, mode: str, allow: tuple[str, ...]) -> None:
    proxy = Proxy(mode, allow)
    server = await asyncio.start_server(proxy.handle, "0.0.0.0", port)
    print(f"sandbox proxy on :{port} mode={mode} allow={len(allow)} sites", flush=True)
    async with server:
        await server.serve_forever()


if __name__ == "__main__":
    allow = tuple(s.strip().lower() for s in os.environ.get("PROXY_ALLOW", ",".join(DEFAULT_ALLOW)).split(",") if s.strip())
    mode = os.environ.get("PROXY_MODE", "allowlist")
    if mode not in ("allowlist", "open"):
        sys.exit("PROXY_MODE must be allowlist or open")
    asyncio.run(serve(int(os.environ.get("PROXY_PORT", "3128")), mode, allow))
