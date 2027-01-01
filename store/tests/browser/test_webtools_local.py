"""C-496: the model's fetch may read local addresses (any port) while "Let the browsers open local addresses" is on; with it off nothing changes."""

import json
import socket
import threading
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

import pytest

from chatstore import webtools
from chatstore.local_access import CONFIG_KEY, LocalAccess
from chatstore.prefs import Prefs
from chatstore.webtools import Fetcher, WebError, fetch


class Site(BaseHTTPRequestHandler):
    def log_message(self, *a: object) -> None:
        pass

    def do_GET(self) -> None:
        if self.path == "/text":
            body = b"local words"
            self.send_response(200)
            self.send_header("content-type", "text/plain")
            self.send_header("content-length", str(len(body)))
            self.end_headers()
            self.wfile.write(body)
            return
        self.send_response(302)
        self.send_header("location", "/text")
        self.send_header("content-length", "0")
        self.end_headers()


@pytest.fixture()
def site():
    server = ThreadingHTTPServer(("127.0.0.1", 0), Site)
    threading.Thread(target=server.serve_forever, daemon=True).start()
    yield server.server_address[1]
    server.shutdown()


def on() -> Fetcher:
    return Fetcher(local=lambda: True, resolve=lambda h, p: ["93.184.216.34"])


def off() -> Fetcher:
    return Fetcher(local=lambda: False, resolve=lambda h, p: ["93.184.216.34"])


def test_switch_on_reads_a_local_server_on_any_port_and_marks_it_untrusted(site: int) -> None:
    out = fetch(f"http://127.0.0.1:{site}/text", fetcher=on())
    assert out.startswith(webtools.UNTRUSTED) and "local words" in out
    assert "local words" in fetch(f"http://127.0.0.1:{site}/hop", fetcher=on())  # local to local redirect


def test_switch_off_is_todays_behaviour_and_says_what_to_do(site: int) -> None:
    out = fetch(f"http://127.0.0.1:{site}/text", fetcher=off())
    assert out.startswith("Could not read that page") and "This is my own Mac" in out and "local words" not in out
    with pytest.raises(WebError, match="local addresses are off"):
        off().check("http://192.168.1.5/")
    with pytest.raises(WebError, match="only 80 and 443"):
        off().check("http://example.com:8124/")  # public hosts keep the port rule either way


def test_the_decision_for_margins_own_ports_needs_no_network() -> None:
    for port in (8123, 8124, 6026, 8888):
        _scheme, _host, p, address, path = on().check(f"http://127.0.0.1:{port}/api/x?y=1")
        assert (p, address, path) == (port, "127.0.0.1", "/api/x?y=1")
        with pytest.raises(WebError):
            off().check(f"http://127.0.0.1:{port}/")


def test_local_forms_are_allowed_with_the_switch_on() -> None:
    f = on()
    for url in ("http://localhost:3000/", "http://app.localhost/", "http://10.1.2.3:5000/", "http://172.16.0.9/", "http://192.168.0.2:8080/", "http://[::1]:9/", "http://[fd12::1]/", "http://127.1/"):
        f.check(url)


def test_never_open_whatever_the_switch_says() -> None:
    f = on()
    for url in (
        "http://169.254.169.254/latest/meta-data/", "http://[fe80::1]/", "http://[fd00:ec2::254]/", "http://0.0.0.0:8124/", "http://[::]/",
        "http://224.0.0.1/", "http://100.64.0.1/", "http://user:pw@127.0.0.1:8124/", "http://127.0.0.1:8124@evil.example/", "file:///etc/passwd", "ftp://127.0.0.1/", "gopher://localhost/",
    ):
        with pytest.raises(WebError):
            f.check(url)
        assert fetch(url, fetcher=f).startswith("Could not read that page")


def test_a_public_name_that_answers_local_stays_refused() -> None:
    evil = Fetcher(local=lambda: True, resolve=lambda h, p: ["127.0.0.1"])
    with pytest.raises(WebError, match="not a public internet address"):
        evil.check("https://evil.example/")
    mixed = Fetcher(local=lambda: True, resolve=lambda h, p: ["10.0.0.5", "93.184.216.34"])
    with pytest.raises(WebError, match="not a local address"):
        mixed.check("http://printer.local/")
    ok = Fetcher(local=lambda: True, resolve=lambda h, p: ["192.168.1.9"])
    assert ok.check("http://printer.local:631/")[3] == "192.168.1.9"


def test_a_public_page_may_not_redirect_into_a_local_address(monkeypatch: pytest.MonkeyPatch) -> None:
    f = on()
    calls: list[str] = []

    class Resp:
        status = 302
        reason = "Found"

        def getheader(self, name: str) -> str:
            return "http://127.0.0.1:8124/api/chats"

    class Conn:
        def close(self) -> None:
            pass

    def fake(scheme: str, host: str, port: int, address: str, path: str, *rest: object) -> tuple[Resp, Conn]:
        calls.append(host)
        return Resp(), Conn()

    monkeypatch.setattr(f, "_request", fake)
    out = fetch("https://public.example/", fetcher=f)
    assert "may not lead to one" in out and calls == ["public.example"]  # the local hop was never requested


class Site6(ThreadingHTTPServer):
    address_family = socket.AF_INET6


def test_localhost_reaches_a_server_that_listens_on_ipv6_only() -> None:
    try:
        server = Site6(("::1", 0), Site)
    except OSError:
        pytest.skip("no IPv6 loopback here")
    threading.Thread(target=server.serve_forever, daemon=True).start()
    try:
        assert "local words" in on().get(f"http://localhost:{server.server_address[1]}/text").text
    finally:
        server.shutdown()


def test_a_new_install_refuses_a_fetch_to_margins_own_port_until_the_owner_turns_it_on(tmp_path: Path) -> None:
    """C-510: the switch the server hands to fetch is read from the settings file: none saved means off, and saving it on in settings opens it."""
    prefs = Prefs(tmp_path / "prefs.json")
    access = LocalAccess(prefs, tmp_path)
    assert access.own_mac().shell_sockets is False  # a new install keeps every block, sockets included
    fetcher = Fetcher(local=lambda: access.own_mac().browser_local, resolve=lambda h, p: ["93.184.216.34"])
    with pytest.raises(WebError, match="local addresses are off"):
        fetcher.check("http://127.0.0.1:8124/api/chats")
    assert fetch("http://127.0.0.1:8124/api/chats", fetcher=fetcher).startswith("Could not read that page")
    prefs.set(CONFIG_KEY, json.dumps({"ownMacBrowserLocal": True}))
    assert fetcher.check("http://127.0.0.1:8124/api/chats")[2] == 8124
    prefs.set(CONFIG_KEY, json.dumps({"ownMacBrowserLocal": False}))
    with pytest.raises(WebError, match="local addresses are off"):
        fetcher.check("http://127.0.0.1:8124/api/chats")
