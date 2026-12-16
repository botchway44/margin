"""C-422 Slice 2: egress_local (the address rule, D3/D4) and the proxy's local policy (D8), with REAL servers on free ports and a fake resolver."""

from __future__ import annotations

import asyncio
import json
import os
import socket
import threading
from collections.abc import Iterator
from contextlib import contextmanager
from pathlib import Path

import pytest

from chatstore import egress_local as rules
from chatstore.egress_proxy import DEFAULT_ALLOW, LocalPolicy, Proxy, Refused, decide, decide_all

TABLE = json.loads((Path(__file__).parent / "fixtures" / "local-addresses.json").read_text())["cases"]
DNS = {
    "rebinds.example.com": ["127.0.0.1"],
    "rebinds10.example.com": ["10.0.0.5"],
    "meta.example.com": ["169.254.169.254"],
    "example.com": ["93.184.216.34"],
    "printer.local": ["192.168.1.20"],
    "loop.local": ["127.0.0.1"],
    "evil.local": ["93.184.216.34"],
    "mixed.local": ["192.168.1.20", "93.184.216.34"],
}


async def resolver(host: str, port: int) -> list[str]:
    return DNS.get(host, [])


def run(coro):
    return asyncio.run(coro)


def policy(folder: Path, *, on: bool, ports: tuple[int, ...] = (8123, 8124), desktop: dict[str, int] | None = None, own: int = 0) -> LocalPolicy:
    (folder).mkdir(parents=True, exist_ok=True)
    (folder / "state.json").write_text(json.dumps({"switches": {"browser_local": on}, "ports": list(ports)}))
    if desktop is not None:
        (folder / "desktop-ports.json").write_text(json.dumps(desktop))
    return LocalPolicy(rules.LocalState(str(folder)), own)


@pytest.mark.parametrize("case", TABLE, ids=lambda c: c["host"])
def test_the_shared_table_in_python(case: dict[str, str]) -> None:
    assert rules.classify(case["host"]) == case["class"]


def test_a_numeric_host_is_read_like_a_browser_does_not_matched_as_text() -> None:
    for host in ("127.1", "0x7f.1", "0177.0.0.1", "2130706433", "0x7f000001"):
        assert rules.classify(host) == rules.LOCAL
        assert rules.local_addresses(host) == ["127.0.0.1"]


def test_localhost_tries_both_loopbacks_and_never_asks_dns() -> None:
    assert rules.local_addresses("localhost") == ["127.0.0.1", "::1"]
    assert rules.local_addresses("app.localhost.") == ["127.0.0.1", "::1"]
    assert rules.local_addresses("printer.local") is None


# ---- the policy ---------------------------------------------------------------------------------------------------------------------------------------------

def test_with_the_switch_off_or_no_policy_nothing_local_is_reached(tmp_path: Path) -> None:
    off = policy(tmp_path / "off", on=False)
    for host in ("127.0.0.1", "localhost", "10.0.0.5", "printer.local"):
        for local in (None, off):
            with pytest.raises(Refused):
                run(decide(host, 3000, "open", DEFAULT_ALLOW, resolver, local))


def test_with_the_switch_on_local_hosts_open_on_any_port_and_public_ones_keep_80_and_443(tmp_path: Path) -> None:
    on = policy(tmp_path / "on", on=True)
    assert run(decide_all("localhost", 3000, "open", DEFAULT_ALLOW, resolver, on)) == ["127.0.0.1", "::1"]
    assert run(decide("127.1", 5173, "open", DEFAULT_ALLOW, resolver, on)) == "127.0.0.1"
    assert run(decide("192.168.1.20", 8080, "open", DEFAULT_ALLOW, resolver, on)) == "192.168.1.20"
    assert run(decide("printer.local", 631, "open", DEFAULT_ALLOW, resolver, on)) == "192.168.1.20"
    assert run(decide("example.com", 443, "open", DEFAULT_ALLOW, resolver, on)) == "93.184.216.34"
    with pytest.raises(Refused, match="only 80 and 443"):
        run(decide("example.com", 3000, "open", DEFAULT_ALLOW, resolver, on))


def test_margin_ports_are_refused_on_every_local_address_with_the_switch_on(tmp_path: Path) -> None:
    on = policy(tmp_path / "on", on=True, ports=(8123, 8124, 6026), desktop={"proxy": 51111, "oauth": 51222}, own=51333)
    for host in ("localhost", "127.0.0.1", "127.1", "[::1]", "10.1.2.3", "192.168.1.20", "printer.local", "::ffff:127.0.0.1"):
        for port in (8123, 8124, 6026, 51111, 51222, 51333):
            with pytest.raises(Refused, match="Margin's own ports"):
                run(decide(host, port, "open", DEFAULT_ALLOW, resolver, on))
    assert run(decide("127.0.0.1", 8125, "open", DEFAULT_ALLOW, resolver, on)) == "127.0.0.1"  # positive control: the next port opens


def test_the_never_ranges_stay_closed_with_the_switch_on(tmp_path: Path) -> None:
    on = policy(tmp_path / "on", on=True)
    for host in ("0.0.0.0", "169.254.169.254", "fd00:ec2::254", "100.108.1.1", "0.250.250.254", "fe80::1", "224.0.0.1", "::"):
        for port in (80, 443, 3000):
            with pytest.raises(Refused, match="never open"):
                run(decide(host, port, "open", DEFAULT_ALLOW, resolver, on))


def test_a_name_that_resolves_local_is_refused_by_how_it_is_written_not_by_what_it_resolves_to(tmp_path: Path) -> None:
    """DNS rebinding (D4): `evil.com` answering 127.0.0.1 or 10.0.0.5 gets nothing, with the switch on."""
    on = policy(tmp_path / "on", on=True)
    for host in ("rebinds.example.com", "rebinds10.example.com"):
        with pytest.raises(Refused, match="use localhost, an IP address or a .local name"):
            run(decide(host, 443, "open", DEFAULT_ALLOW, resolver, on))
    with pytest.raises(Refused, match="not a public internet address"):
        run(decide("meta.example.com", 443, "open", DEFAULT_ALLOW, resolver, on))


def test_a_dot_local_name_must_resolve_only_to_local_addresses(tmp_path: Path) -> None:
    on = policy(tmp_path / "on", on=True)
    assert run(decide("loop.local", 3000, "open", DEFAULT_ALLOW, resolver, on)) == "127.0.0.1"
    for host in ("evil.local", "mixed.local", "nothing.local"):
        with pytest.raises(Refused):
            run(decide(host, 3000, "open", DEFAULT_ALLOW, resolver, on))


def test_a_flip_takes_effect_on_the_next_call_and_a_broken_file_means_off(tmp_path: Path) -> None:
    folder = tmp_path / "mirror"
    live = policy(folder, on=True)
    assert run(decide("127.0.0.1", 3000, "open", DEFAULT_ALLOW, resolver, live)) == "127.0.0.1"
    policy(folder, on=False)
    os.utime(folder / "state.json", ns=(1, 2_000_000_000))  # (a rewrite within one clock tick must still be seen: the mtime differs)
    with pytest.raises(Refused, match="local addresses are off"):
        run(decide("127.0.0.1", 3000, "open", DEFAULT_ALLOW, resolver, live))
    policy(folder, on=True)
    os.utime(folder / "state.json", ns=(1, 3_000_000_000))
    assert run(decide("127.0.0.1", 3000, "open", DEFAULT_ALLOW, resolver, live)) == "127.0.0.1"
    (folder / "state.json").write_text('{"switches": {"browser_loc')  # half written
    os.utime(folder / "state.json", ns=(1, 4_000_000_000))
    with pytest.raises(Refused):
        run(decide("127.0.0.1", 3000, "open", DEFAULT_ALLOW, resolver, live))
    (folder / "state.json").write_text(json.dumps({"switches": {"browser_local": "true"}}))  # not a boolean
    os.utime(folder / "state.json", ns=(1, 5_000_000_000))
    with pytest.raises(Refused):
        run(decide("127.0.0.1", 3000, "open", DEFAULT_ALLOW, resolver, live))
    (folder / "state.json").unlink()
    with pytest.raises(Refused):
        run(decide("127.0.0.1", 3000, "open", DEFAULT_ALLOW, resolver, live))


# ---- through the real proxy to a real local server ---------------------------------------------------------------------------------------------------------

@contextmanager
def web_server() -> Iterator[tuple[int, list[int]]]:
    hits = [0]
    server = socket.socket()
    server.bind(("127.0.0.1", 0))
    server.listen(5)
    port = server.getsockname()[1]

    def serve() -> None:
        while True:
            try:
                conn, _ = server.accept()
            except OSError:
                return
            conn.recv(4096)
            hits[0] += 1
            conn.sendall(b"HTTP/1.0 200 OK\r\nContent-Length: 3\r\n\r\nhit")
            conn.close()

    threading.Thread(target=serve, daemon=True).start()
    try:
        yield port, hits
    finally:
        server.close()


async def through(proxy: Proxy, request: bytes) -> bytes:
    server = await asyncio.start_server(proxy.handle, "127.0.0.1", 0)
    port = server.sockets[0].getsockname()[1]
    async with server:
        reader, writer = await asyncio.open_connection("127.0.0.1", port)
        writer.write(request)
        await writer.drain()
        data = await asyncio.wait_for(reader.read(65536), 10)
        writer.close()
        return data


@pytest.mark.parametrize("host", ["127.0.0.1", "localhost", "127.1"])
def test_the_real_proxy_reaches_a_real_local_server_only_while_the_switch_is_on(tmp_path: Path, host: str) -> None:
    with web_server() as (port, hits):
        request = f"GET http://{host}:{port}/ HTTP/1.1\r\nHost: {host}:{port}\r\n\r\n".encode()
        folder = tmp_path / "m"
        local = policy(folder, on=False)
        proxy = Proxy("open", DEFAULT_ALLOW, local=local)
        assert b"403" in run(through(proxy, request)) and hits[0] == 0
        policy(folder, on=True)
        os.utime(folder / "state.json", ns=(1, 9_000_000_000))
        assert b"hit" in run(through(proxy, request)) and hits[0] == 1
        policy(folder, on=True, ports=(8123, port))  # now it is one of Margin's ports
        os.utime(folder / "state.json", ns=(1, 9_500_000_000))
        assert b"403" in run(through(proxy, request)) and hits[0] == 1


def test_the_real_proxy_refuses_connect_to_a_margin_port_and_to_its_own_listener(tmp_path: Path) -> None:
    with web_server() as (port, hits):
        local = policy(tmp_path / "m", on=True, ports=(port,))
        assert b"403" in run(through(Proxy("open", DEFAULT_ALLOW, local=local), f"CONNECT 127.0.0.1:{port} HTTP/1.1\r\n\r\n".encode()))
        assert hits[0] == 0
    with web_server() as (port2, hits2):
        local2 = policy(tmp_path / "m2", on=True, own=port2)
        assert b"403" in run(through(Proxy("open", DEFAULT_ALLOW, local=local2), f"CONNECT 127.0.0.1:{port2} HTTP/1.1\r\n\r\n".encode()))
        assert hits2[0] == 0


def test_the_sandboxes_proxy_without_a_policy_is_unchanged(tmp_path: Path) -> None:
    with web_server() as (port, hits):
        assert b"403" in run(through(Proxy("open", DEFAULT_ALLOW), f"GET http://127.0.0.1:{port}/ HTTP/1.1\r\nHost: x\r\n\r\n".encode()))
        assert hits[0] == 0
