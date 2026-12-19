import asyncio

import pytest

from chatstore.egress_proxy import DEFAULT_ALLOW, Proxy, Refused, allowed_name, decide, is_public

DNS = {
    "pypi.org": ["151.101.0.223"],
    "files.pythonhosted.org": ["151.101.1.63", "2a04:4e42::319"],
    "evil.pypi.org": ["0.250.250.254"],  # a name under an allowed site that points at the Mac
    "mixed.github.com": ["140.82.112.3", "10.0.0.5"],
    "localhost.github.com": ["127.0.0.1"],
    "rebind.example.com": ["192.168.1.10"],
    "example.com": ["93.184.216.34"],
    "meta.example.com": ["169.254.169.254"],
    "tailnet.example.com": ["100.100.100.100"],
    "v6.example.com": ["::1"],
    "mapped.example.com": ["::ffff:127.0.0.1"],
    "empty.example.com": [],
}


async def resolver(host: str, port: int) -> list[str]:
    return DNS.get(host, [])


def run(coro):
    return asyncio.run(coro)


@pytest.mark.parametrize("ip,public", [
    ("151.101.0.223", True), ("93.184.216.34", True), ("2a04:4e42::319", True),
    ("127.0.0.1", False), ("::1", False), ("10.1.2.3", False), ("172.16.0.1", False), ("192.168.1.1", False),
    ("169.254.169.254", False), ("0.250.250.254", False), ("100.64.1.1", False), ("198.19.249.3", False),
    ("fd07:b51a:cc66:f0::fe", False), ("fe80::1", False), ("::ffff:127.0.0.1", False), ("0.0.0.0", False),
    ("not an ip", False),
    # IPv4 addresses hidden inside IPv6 ones, and IPv6 ranges that are not the public internet
    ("::ffff:7f00:1", False), ("::ffff:c0a8:101", False), ("::7f00:1", False), ("::a00:1", False), ("64:ff9b::7f00:1", False),
    ("64:ff9b::a9fe:a9fe", False), ("2002:7f00:1::", False), ("fec0::1", False), ("ff02::1", False), ("::", False),
    ("::ffff:808:808", True), ("64:ff9b::808:808", True), ("2606:4700::1111", True),
])
def test_what_counts_as_a_public_address(ip, public):
    assert is_public(ip) is public


def test_sub_domains_of_allowed_sites_are_allowed_and_look_alikes_are_not():
    assert allowed_name("pypi.org", DEFAULT_ALLOW) and allowed_name("PYPI.ORG.", DEFAULT_ALLOW)
    assert allowed_name("api.github.com", DEFAULT_ALLOW)
    assert not allowed_name("evilpypi.org", DEFAULT_ALLOW) and not allowed_name("pypi.org.evil.com", DEFAULT_ALLOW)


def test_an_allowed_site_on_a_normal_port_is_connected_to_the_checked_address():
    assert run(decide("pypi.org", 443, "allowlist", DEFAULT_ALLOW, resolver)) == "151.101.0.223"
    assert run(decide("files.pythonhosted.org", 80, "allowlist", DEFAULT_ALLOW, resolver)) == "151.101.1.63"


@pytest.mark.parametrize("host,port", [
    ("example.com", 443),            # not on the list
    ("evil.pypi.org", 443),          # on the list, but it points at the Mac
    ("mixed.github.com", 443),       # one public and one private answer: refuse all
    ("localhost.github.com", 443),
    ("pypi.org", 8124),              # the chat store's port
    ("pypi.org", 22),
    ("0.250.250.254", 443),          # a raw address
    ("127.0.0.1", 80),
    ("empty.example.com", 443),
    ("", 443),
])
def test_allowlist_mode_refuses(host, port):
    with pytest.raises(Refused):
        run(decide(host, port, "allowlist", DEFAULT_ALLOW, resolver))


@pytest.mark.parametrize("host", ["rebind.example.com", "meta.example.com", "tailnet.example.com", "v6.example.com",
                                  "mapped.example.com", "evil.pypi.org", "localhost.github.com", "empty.example.com"])
def test_open_mode_still_never_reaches_a_private_address(host):
    with pytest.raises(Refused):
        run(decide(host, 443, "open", (), resolver))


def test_open_mode_reaches_any_public_site_by_name_or_by_public_address():
    assert run(decide("example.com", 443, "open", (), resolver)) == "93.184.216.34"
    assert run(decide("93.184.216.34", 443, "open", (), resolver)) == "93.184.216.34"
    with pytest.raises(Refused):
        run(decide("10.0.0.1", 443, "open", (), resolver))
    with pytest.raises(Refused):
        run(decide("example.com", 25, "open", (), resolver))


def test_the_proxy_answers_403_with_the_reason_and_serves_nothing(unused_tcp_port=None):
    async def scenario():
        proxy = Proxy("allowlist", DEFAULT_ALLOW, resolver)
        server = await asyncio.start_server(proxy.handle, "127.0.0.1", 0)
        port = server.sockets[0].getsockname()[1]
        async with server:
            out = {}
            for name, request in {
                "connect_mac_8124": b"CONNECT 0.250.250.254:8124 HTTP/1.1\r\nHost: x\r\n\r\n",
                "connect_mac_443": b"CONNECT 0.250.250.254:443 HTTP/1.1\r\nHost: x\r\n\r\n",
                "connect_name_443": b"CONNECT host.docker.internal:443 HTTP/1.1\r\nHost: x\r\n\r\n",
                "http_store": b"GET http://pypi.org:8124/api/conversations HTTP/1.1\r\nHost: x\r\n\r\n",
                "garbage": b"hello\r\n\r\n",
            }.items():
                r, w = await asyncio.open_connection("127.0.0.1", port)
                w.write(request)
                await w.drain()
                out[name] = (await asyncio.wait_for(r.read(500), 5)).decode(errors="replace")
                w.close()
            return out
    out = run(scenario())
    assert all(v.startswith("HTTP/1.1 403") for v in out.values()), out
    assert "port 8124" in out["connect_mac_8124"] and "port 8124" in out["http_store"]
    assert "raw addresses" in out["connect_mac_443"]  # the Mac's special address, by number
    assert "not on the allowed list" in out["connect_name_443"]  # the Mac's special name
