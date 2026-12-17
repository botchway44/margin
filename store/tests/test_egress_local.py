"""C-422 Slice 2: egress_local (the address rule, D3/D4) and the proxy's local policy (D8), with REAL servers on free ports and a fake resolver."""

from __future__ import annotations

import asyncio
import json
import os
import socket
import threading
import time
from collections.abc import Iterator
from contextlib import closing, contextmanager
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
        while True:  # the rest of the answer (the proxy writes a checked response in pieces); a tunnel that stays open ends at the first quiet moment
            try:
                more = await asyncio.wait_for(reader.read(65536), 0.4)
            except asyncio.TimeoutError:
                break
            if not more:
                break
            data += more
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


# ---- Slice 3: the hidden browser's own proxy (secret, 407, gateway) ---------------------------------------------------------------------------------------------

def basic(user: str, password: str) -> str:
    import base64

    return "Basic " + base64.b64encode(f"{user}:{password}".encode()).decode()


def test_only_a_client_with_the_secret_may_reach_local_addresses(tmp_path: Path) -> None:
    local = LocalPolicy(policy(tmp_path / "m", on=True).state, 0, secret="s3cret-value-for-test")
    assert local.permits(basic("chat", "s3cret-value-for-test")) is True
    for header in ("", basic("job", ""), basic("job", "job"), basic("chat", "s3cret-value-for-tesT"), basic("chat", "s3cret-value-for-test-"), "Bearer s3cret-value-for-test", "Basic !!!notbase64!!!"):
        assert local.permits(header) is False, header
    assert LocalPolicy(policy(tmp_path / "n", on=True).state).permits("") is True  # the visible browser's proxy has no secret: loopback is its only listener


def test_the_browsers_proxy_asks_for_credentials_and_only_the_secret_reaches_local(tmp_path: Path) -> None:
    with web_server() as (port, hits):
        local = LocalPolicy(policy(tmp_path / "m", on=True).state, 0, secret="s3cret-value-for-test")
        proxy = Proxy("open", DEFAULT_ALLOW, local=local)
        plain = f"GET http://127.0.0.1:{port}/ HTTP/1.1\r\nHost: x\r\n"
        assert b"407" in run(through(proxy, (plain + "\r\n").encode())) and hits[0] == 0
        assert b"403" in run(through(proxy, (plain + f"Proxy-Authorization: {basic('job', '')}\r\n\r\n").encode())) and hits[0] == 0  # a scheduled run: strict
        assert b"hit" in run(through(proxy, (plain + f"Proxy-Authorization: {basic('chat', 's3cret-value-for-test')}\r\n\r\n").encode())) and hits[0] == 1


def test_loopback_becomes_the_gateways_address_and_the_lan_goes_straight(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(socket, "gethostbyname", lambda name: "10.9.8.7" if name == "margin-mac" else "1.2.3.4")
    local = LocalPolicy(policy(tmp_path / "m", on=True).state, 0, secret="x", gateway="margin-mac")
    assert run(decide_all("localhost", 3000, "open", DEFAULT_ALLOW, resolver, local)) == ["10.9.8.7"]
    assert run(decide_all("127.0.0.1", 3000, "open", DEFAULT_ALLOW, resolver, local)) == ["10.9.8.7"]
    assert run(decide_all("[::1]", 3000, "open", DEFAULT_ALLOW, resolver, local)) == ["10.9.8.7"]
    assert run(decide_all("192.168.1.20", 3000, "open", DEFAULT_ALLOW, resolver, local)) == ["192.168.1.20"]
    assert run(decide_all("printer.local", 631, "open", DEFAULT_ALLOW, resolver, local)) == ["192.168.1.20"]
    for host in ("margin-mac", "0.250.250.254", "host.docker.internal"):  # asking for the gateway by name or address is a refusal, not a way in
        with pytest.raises(Refused):
            run(decide_all(host, 3000, "open", DEFAULT_ALLOW, resolver, local))
    for port in (8123, 8124):  # on OrbStack the gateway address IS the store: its port never opens
        with pytest.raises(Refused, match="Margin's own ports"):
            run(decide_all("localhost", port, "open", DEFAULT_ALLOW, resolver, local))


def test_the_proxy_file_alone_still_starts_and_stays_strict(tmp_path: Path) -> None:
    """A sandbox proxy container made before egress_local.py existed has egress_proxy.py alone: it must still start, and never reach a local address."""
    import shutil
    import subprocess
    import sys
    import time

    shutil.copy(Path(__file__).parents[1] / "src" / "chatstore" / "egress_proxy.py", tmp_path / "egress_proxy.py")
    with web_server() as (port, hits):
        with closing(socket.socket()) as probe:
            probe.bind(("127.0.0.1", 0))
            listen = probe.getsockname()[1]
        env = {"PATH": os.environ.get("PATH", ""), "PROXY_PORT": str(listen), "PROXY_BIND": "127.0.0.1", "PROXY_MODE": "open"}
        child = subprocess.Popen([sys.executable, "-I", str(tmp_path / "egress_proxy.py")], cwd=tmp_path, env=env, stdout=subprocess.DEVNULL, stderr=subprocess.PIPE)
        try:
            for _ in range(50):
                try:
                    socket.create_connection(("127.0.0.1", listen), 1).close()
                    break
                except OSError:
                    time.sleep(0.1)
            with closing(socket.create_connection(("127.0.0.1", listen), 5)) as conn:
                conn.sendall(f"GET http://127.0.0.1:{port}/ HTTP/1.1\r\nHost: x\r\n\r\n".encode())
                assert b"403" in conn.recv(4096)
            assert hits[0] == 0 and child.poll() is None
        finally:
            child.kill()
            child.wait()


# ---- review fixes (C3, C4) --------------------------------------------------------------------------------------------------------------------------------------

def test_the_fixed_margin_ports_are_refused_by_the_proxy_itself_even_with_an_empty_mirror_list(tmp_path: Path) -> None:
    on = policy(tmp_path / "m", on=True, ports=())
    for port in (8123, 8124, 6026, 8888):
        for host in ("localhost", "127.0.0.1", "[::1]", "192.168.1.20"):
            with pytest.raises(Refused, match="Margin's own ports"):
                run(decide(host, port, "open", DEFAULT_ALLOW, resolver, on))
    assert run(decide("127.0.0.1", 8889, "open", DEFAULT_ALLOW, resolver, on)) == "127.0.0.1"  # positive control


def test_split_authority_reads_every_spelling() -> None:
    from chatstore.egress_proxy import split_authority

    assert split_authority("host") == ("host", "")
    assert split_authority("host:81") == ("host", "81")
    assert split_authority("[::1]") == ("::1", "")
    assert split_authority("[::1]:8080") == ("::1", "8080")
    assert split_authority("user:pw@host:9") == ("host", "9")
    assert split_authority("[fe80::1]:7") == ("fe80::1", "7")


def test_a_plain_http_request_to_an_ipv6_literal_reaches_the_server(tmp_path: Path) -> None:
    server = socket.socket(socket.AF_INET6)
    server.bind(("::1", 0))
    server.listen(5)
    port = server.getsockname()[1]
    hits = [0]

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
        proxy = Proxy("open", DEFAULT_ALLOW, local=policy(tmp_path / "m", on=True))
        assert b"hit" in run(through(proxy, f"GET http://[::1]:{port}/ HTTP/1.1\r\nHost: x\r\n\r\n".encode())) and hits[0] == 1
    finally:
        server.close()


# ---- round 2: WebRTC's CONNECT carries no User-Agent (B-R3) ---------------------------------------------------------------------------------------------------

def test_a_local_connect_without_a_user_agent_is_refused_and_a_pages_connect_is_served(tmp_path: Path) -> None:
    """Chromium 140 (Electron 38): a page's CONNECT has Host, Proxy-Connection and User-Agent; WebRTC's TURN-over-TCP CONNECT has no User-Agent. The proxy treats such a CONNECT as the strict one."""
    with web_server() as (port, hits):
        proxy = Proxy("open", DEFAULT_ALLOW, local=policy(tmp_path / "m", on=True))
        target = f"127.0.0.1:{port}"
        webrtc = f"CONNECT {target} HTTP/1.1\r\nHost: {target}\r\nProxy-Connection: keep-alive\r\n\r\n".encode()
        page = f"CONNECT {target} HTTP/1.1\r\nHost: {target}\r\nProxy-Connection: keep-alive\r\nUser-Agent: Mozilla/5.0 Chromium/140\r\n\r\n".encode()
        assert b" 403 " in run(through(proxy, webrtc)).split(b"\r\n")[0] + b" " and hits[0] == 0
        assert b"200 Connection established" in run(through(proxy, page))


def test_the_user_agent_rule_changes_nothing_for_plain_requests_and_public_connects(tmp_path: Path) -> None:
    with web_server() as (port, hits):
        proxy = Proxy("open", DEFAULT_ALLOW, local=policy(tmp_path / "m", on=True))
        assert b"hit" in run(through(proxy, f"GET http://127.0.0.1:{port}/ HTTP/1.1\r\nHost: x\r\n\r\n".encode())), "a plain request has no CONNECT"
        assert hits[0] == 1


# ---- a redirect between a local and a public address is refused by the proxy (round 2, C-R2d and the six spellings of it) ---------------------------------------------

def head_of(*lines: str, status: str = "302 Found") -> bytes:
    return ("HTTP/1.1 " + status + "\r\n" + "\r\n".join(lines)).encode("utf-8")


HERE = "http://localhost:3000/r"


@pytest.mark.parametrize(
    ("lines", "refused"),
    [
        (("Location: http://11.200.200.10/evil",), True),
        (("LOCATION: http://11.200.200.10/evil",), True),
        (("location:http://11.200.200.10/evil",), True),
        (("Location: //11.200.200.10/x",), True),
        (("Location: ///11.200.200.10/x",), True),
        (("Location: http:///11.200.200.10/x",), True),
        (("Location: /\\11.200.200.10/x",), True),  # bslash: a browser reads \ as /
        (("Location: http:\\\\11.200.200.10\\x",), True),  # bslash2
        (("Location: \\\\11.200.200.10\\x",), True),
        (("Location: ht\ttp://11.200.200.10/x",), True),  # (a tab inside is a control character: refused outright)
        (("Location: http://11.200.200.10%2Fx",), True),
        (("Location: http://%31%31.200.200.10/x",), True),  # a percent-encoded host
        (("Location: http://user:pw@11.200.200.10:81/x",), True),
        (("Location: http://\uff11\uff11.200.200.10/x",), True),  # full-width digits fold to the address
        (("Location:", " http://11.200.200.10/x"), True),  # fold: the URL on a continuation line
        (("Location : http://11.200.200.10/x",), True),  # spacecolon
        (("Location\t: http://11.200.200.10/x",), True),
        (("Location: /a", "Location: http://11.200.200.10/x"), True),  # two Locations
        (("Location: http://11.200.200.10/x", "Location: /a"), True),
        (("Location: ",), True),  # empty
        ((), True),  # a redirect with none
        (("Location: javascript:alert(1)",), True),
        (("Location: http:11.200.200.10/x",), True),  # ambiguous: relative to a base of the same scheme in a browser
        (("Location: http://",), True),
        (("Location: http://example.com/x",), True),
        (("Location: http://169.254.169.254/x",), True),
        (("Location: /home",), False),
        (("Location: /",), False),
        (("Location: /dir/",), False),  # a trailing-slash path
        (("Location: /login?next=%2Fapp%2F&x=1#top", "Set-Cookie: sid=1; Path=/"), False),  # a query and a fragment in a relative path
        (("Location: http://localhost:3000/x",), False),  # absolute, byte-identical host and port
        (("Location: http://localhost:3000",), False),
        (("Location: home?next=1#top",), True),  # the structural rule: only a path that starts with / is accepted
        (("Location: ?x=1",), True),
        (("Location: http://127.0.0.1:3001/x", "Set-Cookie: sid=1; Path=/"), True),  # another host and port, even a local one
        (("Location: http://localhost:3001/x",), True),
        (("Location: http://LOCALHOST:3000/x",), True),  # not byte-identical
        (("Location: //localhost:3001/x",), True),
        (("Location: /\\localhost/x",), True),
        (("Location: /a b",), True),
        (("Location: /a\x01b",), True),
        (("Location: /caf\u00e9",), True),  # not ASCII
    ],
)
def test_inspect_head_reads_a_redirect_the_way_a_browser_does_and_fails_closed(lines: tuple[str, ...], refused: bool) -> None:
    from chatstore.egress_proxy import inspect_head

    assert (inspect_head(head_of(*lines), HERE) is not None) is refused, lines


def test_inspect_head_leaves_everything_that_is_not_a_redirect_alone_and_reads_a_public_base_the_other_way() -> None:
    from chatstore.egress_proxy import inspect_head

    assert inspect_head(head_of("Content-Type: text/html", status="200 OK"), HERE) is None
    assert inspect_head(head_of("ETag: x", status="304 Not Modified"), HERE) is None, "a conditional request's 304 has no Location and is not a redirect"
    assert inspect_head(head_of("Location: http://11.200.200.10/x", status="300 Multiple Choices"), HERE) is not None, "a 3xx a browser does not follow but that names a Location is doubt"
    assert inspect_head(head_of("Location: /next"), "http://11.200.200.10/r") is None, "public to public (relative)"
    assert inspect_head(head_of("Location: http://localhost:3000/x"), "http://11.200.200.10/r") is not None, "public to local"
    assert inspect_head(head_of("Location: /x", status="200 OK", ), HERE) is None
    assert inspect_head(head_of("X-A: 1", " folded", status="200 OK"), HERE) is not None, "a folded line anywhere is doubt, whatever the status"
    assert inspect_head(b"HTTP/1.1 banana\r\nX: 1", HERE) is not None


def _serve_raw(chunks_for: dict[bytes, list[bytes]]) -> tuple[socket.socket, int]:
    server = socket.socket()
    server.bind(("127.0.0.1", 0))
    server.listen(8)

    def serve() -> None:
        while True:
            try:
                conn, _ = server.accept()
            except OSError:
                return
            line = conn.recv(4096).split(b"\r\n")[0]
            for key, chunks in chunks_for.items():
                if key in line:
                    for chunk in chunks:
                        conn.sendall(chunk)
                        time.sleep(0.05)
            conn.close()

    threading.Thread(target=serve, daemon=True).start()
    return server, server.getsockname()[1]


@pytest.mark.parametrize(
    "chunks",
    [
        [b"HTTP/1.1 302 Found\r\nLocation: http://11.200.200.10/e\r\nContent-Length: 0\r\n\r\n"],
        [b"HTTP/1.1 103 Early Hints\r\nLink: </a.css>; rel=preload\r\n\r\nHTTP/1.1 302 Found\r\nLocation: http://11.200.200.10/e\r\nContent-Length: 0\r\n\r\n"],
        [b"HTTP/1.1 100 Continue\r\n\r\n", b"HTTP/1.1 302 Found\r\nLocation: /\\11.200.200.10/e\r\nContent-Length: 0\r\n\r\n"],
        [b"HTTP/1.1 103 Early Hints\r\n\r\n", b"HTTP/1.1 103 Early Hints\r\n\r\n", b"HTTP/1.1 100 Continue\r\n\r\n", b"HTTP/1.1 302 Found\r\nLocation:\r\n http://11.200.200.10/e\r\nContent-Length: 0\r\n\r\n"],
        [b"HTTP/1.1 302 Found\r\nLocation : http://11.200.200.10/e\r\nContent-Length: 0\r\n\r\n"],
    ],
    ids=["plain", "early-hints", "continue-backslash", "1xx-storm-fold", "spacecolon"],
)
def test_a_1xx_head_in_front_of_a_hostile_redirect_does_not_hide_it(tmp_path: Path, chunks: list[bytes]) -> None:
    server, port = _serve_raw({b"/go": chunks})
    try:
        proxy = Proxy("open", DEFAULT_ALLOW, local=policy(tmp_path / "m", on=True))
        answer = run(through(proxy, f"GET http://127.0.0.1:{port}/go HTTP/1.1\r\nHost: x\r\n\r\n".encode()))
        assert b"403 Forbidden" in answer, answer
        assert b"11.200.200.10" not in answer.split(b"403 Forbidden", 1)[1], "the hostile address never reaches the browser"
    finally:
        server.close()


def test_a_response_goes_on_with_connection_close_and_the_interim_heads_pass_through(tmp_path: Path) -> None:
    server, port = _serve_raw({b"/ok": [b"HTTP/1.1 103 Early Hints\r\nLink: </a.css>\r\n\r\n", b"HTTP/1.1 200 OK\r\nConnection: keep-alive\r\nKeep-Alive: timeout=5\r\nContent-Length: 2\r\n\r\nhi"]})
    try:
        proxy = Proxy("open", DEFAULT_ALLOW, local=policy(tmp_path / "m", on=True))
        answer = run(through(proxy, f"GET http://127.0.0.1:{port}/ok HTTP/1.1\r\nHost: x\r\n\r\n".encode()))
        assert b"103 Early Hints" in answer and b"200 OK" in answer and answer.endswith(b"hi")
        final = answer.split(b"200 OK", 1)[1].lower()
        assert b"connection: close" in final and b"keep-alive" not in final and b"connection: keep-alive" not in final
    finally:
        server.close()


def test_the_real_proxy_turns_a_local_to_public_redirect_into_a_refusal_and_keeps_a_local_one_with_its_cookie(tmp_path: Path) -> None:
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
            request = conn.recv(4096).split(b"\r\n")[0]
            if b"/to-public" in request:
                conn.sendall(b"HTTP/1.1 302 Found\r\nLocation: http://11.200.200.10/evil\r\nContent-Length: 0\r\n\r\n")
            else:
                conn.sendall(b"HTTP/1.1 302 Found\r\nLocation: /home\r\nSet-Cookie: sid=1\r\nContent-Length: 0\r\n\r\n")
            conn.close()

    threading.Thread(target=serve, daemon=True).start()
    try:
        proxy = Proxy("open", DEFAULT_ALLOW, local=policy(tmp_path / "m", on=True))
        refused = run(through(proxy, f"GET http://127.0.0.1:{port}/to-public HTTP/1.1\r\nHost: x\r\n\r\n".encode()))
        assert b"403" in refused.split(b"\r\n")[0] and b"11.200.200.10" not in refused
        kept = run(through(proxy, f"GET http://127.0.0.1:{port}/login HTTP/1.1\r\nHost: x\r\n\r\n".encode()))
        assert b"302" in kept.split(b"\r\n")[0] and b"Set-Cookie: sid=1" in kept and b"Location: /home" in kept
    finally:
        server.close()


# ---- where a head ENDS (round 2, the fourth class): the proxy and a browser must read the same head -------------------------------------------------------------------

@pytest.mark.parametrize(
    "head",
    [
        b"HTTP/1.1 302 Found\nLocation: http://11.200.200.10/x\n\r\nLocation: /local-decoy\r\n\r\n",  # lfcrlf
        b"HTTP/1.1 302 Found\r\nX: y\nLocation: http://11.200.200.10/x\n\r\nLocation: /local-decoy\r\n\r\n",  # xlf
        b"HTTP/1.1 302 Found\r\nX: y\nLocation: http://11.200.200.10/x\n\n\r\nLocation: /local-decoy\r\n\r\n",  # lflf
        b"HTTP/1.1 302 Found\r\nX: y\r\n\nLocation: http://11.200.200.10/x\r\n\r\n",  # CRLF then a bare LF
        b"HTTP/1.1 302 Found\r\nX: y\r\rLocation: http://11.200.200.10/x\r\n\r\n",  # a bare CR
        b"HTTP/1.1 302 Found\r\nLocation: /ok\r\nX: a\rb\r\n\r\n",
        b"HTTP/1.1 200 OK\nContent-Length: 0\r\n\r\n",  # not even a redirect: an odd line ending is refused whatever the status
    ],
    ids=["lfcrlf", "xlf", "lflf", "crlf-lf", "bare-cr", "cr-inside", "200-bare-lf"],
)
def test_a_head_with_any_line_ending_that_is_not_crlf_is_refused(head: bytes) -> None:
    from chatstore.egress_proxy import BARE_ENDING, inspect_head

    assert BARE_ENDING.search(head)
    assert inspect_head(head[:-4], HERE) is not None


def test_a_canonical_head_has_no_bare_ending() -> None:
    from chatstore.egress_proxy import BARE_ENDING

    assert not BARE_ENDING.search(b"HTTP/1.1 302 Found\r\nLocation: /a\r\nSet-Cookie: a=b\r\n\r\n")


@pytest.mark.parametrize(
    ("value", "ok"),
    [
        ("/", True), ("/a", True), ("/a/b/", True), ("/a.b-c_d~e", True), ("/a?x=1&y=%20z", True), ("/a#/hash/route", True), ("/a;b=c,d:e@f", True), ("/(x)'*+!$", True),
        ("//host/x", False), ("///host", False), ("/\\host", False), ("\\host", False), ("host/x", False), ("?x", False), ("#x", False), ("", False), (" /a", False), ("/a b", False),
        ("/a\tb", False), ("/a\"b", False), ("/a<b", False), ("/a{b}", False), ("/a|b", False), ("/a^b", False), ("/a`b", False),
        ("http://localhost:3000", True), ("http://localhost:3000/", True), ("http://localhost:3000/x?y=1", True),
        ("http://localhost:3000@evil.com/", False), ("http://localhost:30000/x", False), ("http://localhost/x", False), ("https://localhost:3000/x", False), ("http://localhost:3000.evil.com/", False),
        ("http://localhost:3000\\x", False), ("http://localhost:3000//evil.com", False), ("http:localhost:3000/x", False), ("ftp://localhost:3000/x", False),
    ],
)
def test_the_strict_location_rule_accepts_only_a_plain_path_or_the_same_host_and_port(value: str, ok: bool) -> None:
    from chatstore.egress_proxy import location_is_same_host

    assert location_is_same_host(value, "http://localhost:3000/r") is ok, value


def test_a_300_305_306_and_a_duplicate_or_missing_location_are_refused_and_a_304_without_one_passes() -> None:
    from chatstore.egress_proxy import inspect_head

    for status in ("300 Multiple Choices", "305 Use Proxy", "306 Switch", "399 X"):
        assert inspect_head(head_of("Location: /a", status=status), HERE) is not None, status
        assert inspect_head(head_of("X: 1", status=status), HERE) is not None, status
    assert inspect_head(head_of("ETag: x", status="304 Not Modified"), HERE) is None
    assert inspect_head(head_of("Location: /a", status="304 Not Modified"), HERE) is not None
    assert inspect_head(head_of("Location: /a", "Location: /b"), HERE) is not None
    assert inspect_head(head_of("Location: /a", "location: /a"), HERE) is not None
    assert inspect_head(head_of("X: 1"), HERE) is not None


def test_the_real_proxy_refuses_the_three_bare_lf_repros_and_keeps_the_login_chain(tmp_path: Path) -> None:
    repros = {
        b"/lfcrlf": b"HTTP/1.1 302 Found\nLocation: http://11.200.200.10/x\n\r\nLocation: /local-decoy\r\n\r\n",
        b"/xlf": b"HTTP/1.1 302 Found\r\nX: y\nLocation: http://11.200.200.10/x\n\r\nLocation: /local-decoy\r\n\r\n",
        b"/lflf": b"HTTP/1.1 302 Found\r\nX: y\nLocation: http://11.200.200.10/x\n\n\r\nLocation: /local-decoy\r\n\r\n",
        b"/login": b"HTTP/1.1 302 Found\r\nLocation: /home?next=%2Fa\r\nSet-Cookie: sid=1\r\nContent-Length: 0\r\n\r\n",
    }
    server, port = _serve_raw({k: [v] for k, v in repros.items()})
    try:
        proxy = Proxy("open", DEFAULT_ALLOW, local=policy(tmp_path / "m", on=True))
        for path in (b"/lfcrlf", b"/xlf", b"/lflf"):
            answer = run(through(proxy, b"GET http://127.0.0.1:%d%s HTTP/1.1\r\nHost: x\r\n\r\n" % (port, path)))
            assert b"403 Forbidden" in answer and b"11.200.200.10" not in answer.split(b"403 Forbidden", 1)[1], path
        kept = run(through(proxy, b"GET http://127.0.0.1:%d/login HTTP/1.1\r\nHost: x\r\n\r\n" % port))
        assert b" 302 " in kept.split(b"\r\n")[0] and b"Set-Cookie: sid=1" in kept and b"Location: /home?next=%2Fa" in kept
    finally:
        server.close()


# ---- the status line is read exactly (C-427): a browser skips up to 4 junk bytes before `HTTP/`, so the proxy accepts only an exact first line from byte 0 ----------------

STATUS_TABLE = [
    (b"HTTP/1.0 200 OK\r\n", True), (b"HTTP/1.1 200 OK\r\n", True), (b"HTTP/1.1 302\r\n", True), (b"HTTP/1.1 302 Found\r\n", True), (b"HTTP/1.1 302 \r\n", True),
    (b"HTTP/2 200\r\n", False), (b"HTTP/1.11 200 OK\r\n", False), (b"HTTP/1.1\t302 Found\r\n", False), (b"HTTP/1.1  302 Found\r\n", False), (b"HTTP/1.1 302\tFound\r\n", False),
    (b"1 2 HTTP/1.1 302 Found\r\n", False), (b"\r\nHTTP/1.1 302 Found\r\n", False), (b"http/1.1 302 Found\r\n", False), (b"HTTP/1.1 302\x00 Found\r\n", False),
    (b"HTTP/1.1 30 Found\r\n", False), (b"HTTP/1.1 3020 Found\r\n", False), (b"HTTP/1.1 +302 Found\r\n", False), (b"HTTP/1.1 302x Found\r\n", False), (b"ICY 302 Found\r\n", False),
    (b" HTTP/1.1 302 Found\r\n", False), (b"HTTP/1.1 302 Found\n", False), (b"HTTP/0.9 200\r\n", False), (b"", False),
]


@pytest.mark.parametrize(("line", "ok"), STATUS_TABLE)
def test_the_status_line_check_accepts_only_an_exact_http_1x_line(line: bytes, ok: bool) -> None:
    from chatstore.egress_proxy import STATUS_LINE, inspect_head

    assert (STATUS_LINE.fullmatch(line) is not None) is ok, line
    if line.endswith(b"\r\n") and b"\n" not in line[:-2] and b"\r" not in line[:-2]:
        refused = inspect_head(line[:-2] + b"\r\nContent-Length: 0", HERE) is not None
        if not ok:
            assert refused, line
        elif not line.split(b" ")[1].startswith(b"3"):
            assert not refused, line


@pytest.mark.parametrize("junk", ["1", "1 ", "1 2", "1 2 ", "1 2 3", "\r\n", "\x00", "ICY "])
def test_a_junk_prefix_before_http_is_refused_even_for_a_redirect_the_proxy_would_read_as_non_3xx(junk: str) -> None:
    from chatstore.egress_proxy import inspect_head

    head = junk.encode() + b"HTTP/1.1 302 Found\r\nLocation: http://11.200.200.10/evilframe\r\nContent-Length: 0"
    assert inspect_head(head, HERE) is not None


def test_the_real_proxy_refuses_a_junk_prefix_on_a_final_and_on_an_interim_head_and_keeps_a_clean_one(tmp_path: Path) -> None:
    routes: dict[bytes, list[bytes]] = {}
    for n in range(1, 6):
        routes[b"/junk%d " % n] = [("1 2 3 4"[:n]).encode() + b"HTTP/1.1 302 Found\r\nLocation: http://11.200.200.10/evilframe\r\nContent-Length: 0\r\n\r\n"]
    routes[b"/interim "] = [b"1 2 HTTP/1.1 103 Early Hints\r\nLink: </x>; rel=preload\r\n\r\nHTTP/1.1 200 OK\r\nContent-Length: 2\r\n\r\nhi"]
    routes[b"/blank "] = [b"\r\nHTTP/1.1 302 Found\r\nLocation: http://11.200.200.10/evilframe\r\nContent-Length: 0\r\n\r\n"]
    routes[b"/clean "] = [b"HTTP/1.1 103 Early Hints\r\nLink: </x>; rel=preload\r\n\r\nHTTP/1.1 200\r\nContent-Length: 2\r\n\r\nhi"]
    server, port = _serve_raw(routes)
    try:
        proxy = Proxy("open", DEFAULT_ALLOW, local=policy(tmp_path / "m", on=True))
        for path in [b"/junk%d" % n for n in range(1, 6)] + [b"/interim", b"/blank"]:
            answer = run(through(proxy, b"GET http://127.0.0.1:%d%s HTTP/1.1\r\nHost: x\r\n\r\n" % (port, path)))
            assert answer.startswith(b"HTTP/1.1 403 Forbidden") and b"evilframe" not in answer and b"hi" not in answer, (path, answer)
        kept = run(through(proxy, b"GET http://127.0.0.1:%d/clean HTTP/1.1\r\nHost: x\r\n\r\n" % port))
        assert kept.startswith(b"HTTP/1.1 103") and b"HTTP/1.1 200\r\n" in kept and kept.endswith(b"hi")
    finally:
        server.close()


@pytest.mark.parametrize("head", [b"HTTP/1.1 302 Found\nLocation: http://11.200.200.10/x\n\n", b"HTTP/1.1 200 OK\r\nX: y\nContent-Length: 0\n\n"])
def test_a_bare_lf_upstream_that_keeps_the_connection_open_gets_a_403_at_once_not_after_the_idle_timeout(tmp_path: Path, head: bytes) -> None:
    server = socket.socket()
    server.bind(("127.0.0.1", 0))
    server.listen(2)
    port = server.getsockname()[1]
    release = threading.Event()

    def serve() -> None:
        try:
            conn, _ = server.accept()
        except OSError:
            return
        conn.recv(4096)
        conn.sendall(head)
        release.wait(15)  # (the upstream keeps the connection open and says nothing more)
        conn.close()

    threading.Thread(target=serve, daemon=True).start()
    try:
        proxy = Proxy("open", DEFAULT_ALLOW, local=policy(tmp_path / "m", on=True))
        started = time.monotonic()
        answer = run(through(proxy, b"GET http://127.0.0.1:%d/x HTTP/1.1\r\nHost: x\r\n\r\n" % port))
        assert answer.startswith(b"HTTP/1.1 403 Forbidden"), answer
        assert time.monotonic() - started < 2, "the 403 came at the idle timeout, not at once"
    finally:
        release.set()
        server.close()
