"""web_fetch / web_search: the safe fetch (strict in production, injectable in tests), text conversion, search parsing."""

import json
import threading
import urllib.request
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

import pytest

from chatstore import webtools
from chatstore.db import Store
from chatstore.digest import output_read, outputs
from chatstore.egress_proxy import is_public
from chatstore.local_access import CONFIG_KEY
from chatstore.prefs import Prefs
from chatstore.server import make_server
from chatstore.webtools import DuckDuckGo, Fetcher, SearxJson, WebError, fetch, html_to_text, search
from repo_paths import FIXTURES

FIXTURE = FIXTURES / "duckduckgo.html"


@pytest.fixture(autouse=True)
def no_local_engine(monkeypatch: pytest.MonkeyPatch) -> None:
    """C-451: a test never probes the SearXNG on this Mac (127.0.0.1:8888). One that reaches the probe without injecting its own fails here, so the result never depends on whether the person's SearXNG is up."""

    def refuse(url: str = webtools.LOCAL_SEARCH_URL) -> bool:
        raise AssertionError("test contacted the local search engine: pass local=... or patch webtools.local_up")

    monkeypatch.setattr(webtools, "local_up", refuse)

PAGE = """<html><head><title> Hello   page </title><style>.x{}</style></head><body>
<nav><a href="/menu">MENU</a></nav>
<h1>Big heading</h1><p>First <b>paragraph</b> with a <a href="/rel">link text</a>.</p>
<script>alert('SCRIPT')</script>
<ul><li>one</li><li>two</li></ul><footer>FOOTER</footer></body></html>"""


class Site(BaseHTTPRequestHandler):
    def log_message(self, *a: object) -> None:
        pass

    def do_GET(self) -> None:
        path = self.path
        if path == "/page":
            return self.reply(200, "text/html; charset=utf-8", PAGE.encode())
        if path == "/text":
            return self.reply(200, "text/plain", b"plain words")
        if path == "/big":
            return self.reply(200, "text/plain", b"x" * (3 * 1024 * 1024))
        if path == "/long":
            return self.reply(200, "text/plain", b"abcdefghij" * 2000)
        if path == "/image":
            return self.reply(200, "image/png", b"\x89PNG")
        if path == "/loop":
            return self.redirect("/loop")
        if path == "/hop":
            return self.redirect("/text")
        if path == "/to-private":
            return self.redirect(f"http://10.0.0.1:{self.server.server_address[1]}/secret")
        if path == "/missing":
            return self.reply(404, "text/plain", b"nope")
        if path.startswith("/html/"):
            return self.reply(200, "text/html", FIXTURE.read_bytes())
        if path.startswith("/blocked"):
            return self.reply(200, "text/html", b'<div class="anomaly-modal__title">Unfortunately, bots use DuckDuckGo too.</div>')
        if path.startswith("/search?"):
            body = json.dumps({"results": [{"title": "Accra", "url": "https://a.example/x", "content": "city"}, {"url": "https://b.example/"}, {"nourl": 1}]})
            return self.reply(200, "application/json", body.encode())
        self.reply(404, "text/plain", b"?")

    def reply(self, code: int, kind: str, body: bytes) -> None:
        self.send_response(code)
        self.send_header("content-type", kind)
        self.send_header("content-length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def redirect(self, where: str) -> None:
        self.send_response(302)
        self.send_header("location", where)
        self.send_header("content-length", "0")
        self.end_headers()


@pytest.fixture()
def site():
    server = ThreadingHTTPServer(("127.0.0.1", 0), Site)
    threading.Thread(target=server.serve_forever, daemon=True).start()
    yield server.server_address[1]
    server.shutdown()


def local(port: int) -> Fetcher:
    """Test only: lets 127.0.0.1 and the fake port through; every other address still goes through the real check."""
    return Fetcher(public=lambda ip: ip == "127.0.0.1" or is_public(ip), ports={port})


def test_production_refuses_everything_private() -> None:
    for url in (
        "http://127.0.0.1/", "http://10.0.0.1/", "http://169.254.169.254/latest/meta-data/", "http://[::1]/",
        "http://0.250.250.1/", "http://100.64.0.1/", "http://localhost/", "http://127.0.0.1:8124/api/prefs",
        "http://example.com:8124/", "file:///etc/passwd", "ftp://example.com/", "http://user:pw@example.com/",
    ):
        reply = fetch(url)
        assert reply.startswith("Could not read that page"), (url, reply)


def test_production_refuses_a_name_that_resolves_private_and_one_bad_address_among_several() -> None:
    strict = Fetcher(resolve=lambda host, port: ["10.1.2.3"])
    assert "not a public internet address" in fetch("http://innocent.example/", fetcher=strict)
    mixed = Fetcher(resolve=lambda host, port: ["93.184.216.34", "192.168.1.5"])
    assert "192.168.1.5" in fetch("https://mixed.example/", fetcher=mixed)
    with pytest.raises(WebError, match="port 8124"):
        Fetcher(resolve=lambda h, p: ["93.184.216.34"]).check("http://x.example:8124/")


def test_production_refuses_a_redirect_to_a_private_address(site: int) -> None:
    reply = fetch(f"http://127.0.0.1:{site}/to-private", fetcher=local(site))
    assert "10.0.0.1" in reply and "not a public internet address" in reply


def test_connects_to_the_address_it_checked() -> None:
    calls: list[str] = []

    def resolve(host: str, port: int) -> list[str]:
        calls.append(host)
        return ["127.0.0.1"] if len(calls) == 1 else ["10.9.9.9"]  # a second look-up would give a private answer

    f = Fetcher(public=lambda ip: True, ports={1}, resolve=resolve)
    scheme, host, port, address, path = f.check("http://flip.example:1/a?b=1")
    assert (address, path, calls) == ("127.0.0.1", "/a?b=1", ["flip.example"])


def test_reads_a_page_as_readable_text(site: int) -> None:
    out = fetch(f"http://127.0.0.1:{site}/page", fetcher=local(site))
    assert out.startswith(webtools.UNTRUSTED)
    assert "Title: Hello page" in out and "# Big heading" in out
    assert f"link text [http://127.0.0.1:{site}/rel]" in out
    assert "- one" in out and "- two" in out
    assert "MENU" not in out and "SCRIPT" not in out and "FOOTER" not in out


def test_html_conversion_keeps_only_30_links() -> None:
    html = "<body>" + "".join(f'<p><a href="/p{i}">l{i}</a></p>' for i in range(40)) + "</body>"
    title, text = html_to_text(html, "https://x.example/")
    assert "[https://x.example/p29]" in text and "[https://x.example/p30]" not in text and "l39" in text


def test_clipping_and_other_content_types(site: int) -> None:
    f = local(site)
    out = fetch(f"http://127.0.0.1:{site}/long", max_chars=1000, fetcher=f)
    ident = out.split("output_read id=")[1].split("]")[0]
    assert "not shown" in out and out.count("abcdefghij") <= 100
    assert output_read(ident, 0, 8000).startswith("abcdefghij") and len(outputs().load(ident) or "") == 20000  # nothing is lost
    assert "output_read" not in fetch(f"http://127.0.0.1:{site}/text", fetcher=f)
    assert "image/png" in fetch(f"http://127.0.0.1:{site}/image", fetcher=f)
    assert "404" in fetch(f"http://127.0.0.1:{site}/missing", fetcher=f)


def test_read_cap_redirect_limit_and_follow(site: int) -> None:
    f = local(site)
    assert len(f.get(f"http://127.0.0.1:{site}/big").body) == webtools.MAX_BYTES
    assert "plain words" in fetch(f"http://127.0.0.1:{site}/hop", fetcher=f)
    assert "more than 3 redirects" in fetch(f"http://127.0.0.1:{site}/loop", fetcher=f)


def test_search_parses_duckduckgo_and_decodes_the_redirect(site: int) -> None:
    engine = DuckDuckGo(local(site), base=f"http://127.0.0.1:{site}/html/")
    results = engine.search("accra population", 8)
    assert [r.url for r in results] == ["https://en.wikipedia.org/wiki/Accra", "https://example.org/accra?x=1&y=2"]
    assert results[0].title == "Accra - Wikipedia" and results[0].snippet.startswith("Accra is the capital")
    text = search("accra population", engine=engine)
    assert text.startswith(webtools.UNTRUSTED) and "1. Accra - Wikipedia" in text and "https://example.org/accra" in text
    assert len(engine.search("q", 1)) == 1


def test_search_says_so_plainly_when_nothing_or_failure(site: int) -> None:
    class Empty(webtools.Engine):
        def search(self, query: str, count: int) -> list[webtools.Result]:
            return []

    class Broken(webtools.Engine):
        def search(self, query: str, count: int) -> list[webtools.Result]:
            raise WebError("the site answered 403 Forbidden")

    assert "no results" in search("x", engine=Empty())
    assert "Search failed" in search("x", engine=Broken()) and "403" in search("x", engine=Broken())
    assert "needs some words" in search("  ")


def test_searxng_json_mode(site: int) -> None:
    engine = SearxJson(local(site), f"http://127.0.0.1:{site}/")
    out = search("accra", engine=engine)
    assert "1. Accra\n   https://a.example/x\n   city" in out and "2. https://b.example/" in out and "nourl" not in out


def test_a_configured_engine_url_may_be_private_but_nothing_else_is(site: int) -> None:
    # the person's own SearXNG (pref Margin.searchUrl): reachable even on the Mac itself, any port
    out = search("accra", engine_url=f"http://127.0.0.1:{site}", local=lambda: False)  # a SearXNG on this Mac must not change the order
    assert "https://a.example/x" in out
    assert "must start with http" in search("accra", engine_url="file:///x", local=lambda: False)


def test_routes(tmp_path: Path, site: int, monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(webtools, "local_up", lambda url=webtools.LOCAL_SEARCH_URL: False)  # the route has no probe parameter
    prefs = Prefs(tmp_path / "prefs.json")
    server = make_server(Store(str(tmp_path / "c.db")), 0, prefs=prefs)
    threading.Thread(target=server.serve_forever, daemon=True).start()
    base = f"http://127.0.0.1:{server.server_address[1]}"

    def post(path: str, body: object, ctype: str = "application/json") -> tuple[int, dict[str, str]]:
        req = urllib.request.Request(base + path, data=json.dumps(body).encode(), headers={"content-type": ctype}, method="POST")
        try:
            with urllib.request.urlopen(req) as r:
                return r.status, json.loads(r.read())
        except urllib.error.HTTPError as e:
            return e.code, json.loads(e.read())

    try:
        fresh = post("/api/web/fetch", {"url": f"http://127.0.0.1:{site}/text", "maxChars": 500})[1]["content"]
        assert fresh.startswith("Could not read") and "plain words" not in fresh  # C-510: the switch is off in a fresh store, so the route refuses the local fixture
        prefs.set(CONFIG_KEY, json.dumps({"ownMacBrowserLocal": True}))
        code, reply = post("/api/web/fetch", {"url": f"http://127.0.0.1:{site}/text", "maxChars": 500})
        assert code == 200 and "plain words" in reply["content"]  # C-496: turned on in settings, the route reads the local fixture
        assert post("/api/web/fetch", {"url": "http://169.254.169.254/"})[1]["content"].startswith("Could not read")
        prefs.set(CONFIG_KEY, json.dumps({"ownMacBrowserLocal": False}))  # the live switch, read per call
        off = post("/api/web/fetch", {"url": f"http://127.0.0.1:{site}/text"})[1]["content"]
        assert off.startswith("Could not read") and "This is my own Mac" in off and "plain words" not in off
        prefs.set(CONFIG_KEY, json.dumps({"ownMacBrowserLocal": True}))
        assert "plain words" in post("/api/web/fetch", {"url": f"http://127.0.0.1:{site}/text"})[1]["content"]
        assert post("/api/web/fetch", {}, "text/plain")[0] == 415
        prefs.set(webtools.SEARCH_URL_PREF, f"http://127.0.0.1:{site}")
        code, reply = post("/api/web/search", {"query": "accra", "count": 1})
        assert code == 200 and "https://a.example/x" in reply["content"] and "b.example" not in reply["content"]
    finally:
        server.shutdown()


def test_a_duckduckgo_bot_challenge_is_reported_as_such(site: int) -> None:
    out = search("accra", engine=DuckDuckGo(local(site), base=f"http://127.0.0.1:{site}/blocked"))
    assert out.startswith("Search failed") and "human check" in out and "Margin.searchUrl" in out
