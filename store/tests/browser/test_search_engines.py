"""web_search engines: Brave (fixed host, key from the Keychain only), the auto order, and the config routes."""

import json
import logging
import threading
import urllib.error
import urllib.request
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

import pytest

from chatstore import webtools
from chatstore.db import Store
from chatstore.keychain import MemoryKeychain
from chatstore.prefs import Prefs
from chatstore.server import make_server
from chatstore.webtools import Brave, Engine, Fetcher, Result, WebError
from repo_paths import FIXTURES

FIXTURE = FIXTURES / "brave.json"
KEY = "BSAfake-key-for-tests-0123456789"
UI_ORIGIN = "http://127.0.0.1:5173"
UI_HEADERS = {"Origin": UI_ORIGIN, "Sec-Fetch-Site": "same-site"}


class FakeBrave(BaseHTTPRequestHandler):
    seen: list[dict[str, str]] = []

    def log_message(self, *a: object) -> None:
        pass

    def do_GET(self) -> None:
        FakeBrave.seen.append({"path": self.path, "token": self.headers.get("X-Subscription-Token", ""), "accept": self.headers.get("Accept", "")})
        if self.headers.get("X-Subscription-Token") != KEY:
            body, code = b'{"error":"bad key"}', 401
        else:
            body, code = FIXTURE.read_bytes(), 200
        self.send_response(code)
        self.send_header("content-type", "application/json")
        self.send_header("content-length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)


@pytest.fixture()
def brave_port() -> int:
    FakeBrave.seen = []
    server = ThreadingHTTPServer(("127.0.0.1", 0), FakeBrave)
    threading.Thread(target=server.serve_forever, daemon=True).start()
    yield server.server_address[1]
    server.shutdown()


def fake_brave(port: int, key: str = KEY) -> Brave:
    return Brave(Fetcher(trusted=True), key, base=f"http://127.0.0.1:{port}/res/v1/web/search", host="127.0.0.1")


def test_brave_parses_the_saved_reply_and_sends_the_key_as_a_header(brave_port: int) -> None:
    results = fake_brave(brave_port).search("accra population", 3)
    assert [r.title for r in results] == ["Accra - Wikipedia", "Accra population 2026", "https://bare.example/"]
    assert results[0].snippet == "Accra is the capital of Ghana."
    sent = FakeBrave.seen[0]
    assert sent["token"] == KEY and sent["accept"] == "application/json"
    assert "q=accra+population" in sent["path"] and "count=3" in sent["path"]
    assert KEY not in sent["path"]  # the key is never in the address


def test_brave_wrong_key_is_a_plain_failure(brave_port: int) -> None:
    out = webtools.search("x", engine=fake_brave(brave_port, "wrong-key-123456"))
    assert out.startswith("Search failed (Brave)") and "401" in out and "wrong-key" not in out


def test_brave_host_is_fixed(brave_port: int) -> None:
    for base in ("https://evil.example/res/v1/web/search", f"http://127.0.0.1:{brave_port}/res/v1/web/search"):
        with pytest.raises(WebError, match="only ever sent to api.search.brave.com"):
            Brave(Fetcher(trusted=True), KEY, base=base).search("x", 3)
    assert FakeBrave.seen == []  # nothing went out
    assert Brave(Fetcher(), KEY).base == "https://api.search.brave.com/res/v1/web/search"


def test_the_key_is_not_forwarded_across_a_redirect() -> None:
    seen: list[str] = []

    class Target(BaseHTTPRequestHandler):
        def log_message(self, *a: object) -> None:
            pass

        def do_GET(self) -> None:
            seen.append(self.headers.get("X-Subscription-Token", ""))
            self.send_response(200)
            self.send_header("content-type", "application/json")
            self.send_header("content-length", "2")
            self.end_headers()
            self.wfile.write(b"{}")

    class Hop(BaseHTTPRequestHandler):
        def log_message(self, *a: object) -> None:
            pass

        def do_GET(self) -> None:
            self.send_response(302)
            self.send_header("location", f"http://localhost:{target.server_address[1]}/")
            self.send_header("content-length", "0")
            self.end_headers()

    target, hop = ThreadingHTTPServer(("127.0.0.1", 0), Target), ThreadingHTTPServer(("127.0.0.1", 0), Hop)
    for s in (target, hop):
        threading.Thread(target=s.serve_forever, daemon=True).start()
    try:
        Fetcher(trusted=True, resolve=lambda h, p: ["127.0.0.1"]).get(f"http://127.0.0.1:{hop.server_address[1]}/", headers={"X-Subscription-Token": KEY})
    finally:
        target.shutdown()
        hop.shutdown()
    assert seen == [""]


class Fake(Engine):
    def __init__(self, name: str, fail: bool = False) -> None:
        self.name, self.fail, self.calls = name, fail, 0

    def search(self, query: str, count: int) -> list[Result]:
        self.calls += 1
        if self.fail:
            raise WebError("down")
        return [Result(f"from {self.name}", "https://x.example/", "")]


def order(monkeypatch: pytest.MonkeyPatch, own: str, key: str, local: bool) -> list[str]:
    monkeypatch.setattr(webtools, "DuckDuckGo", lambda fetcher: Fake("DuckDuckGo"))
    monkeypatch.setattr(webtools, "Brave", lambda fetcher, k: Fake("Brave"))
    return [e.name for e in webtools.pick_engines(own, key, lambda: local)]


def test_auto_order(monkeypatch: pytest.MonkeyPatch) -> None:
    assert order(monkeypatch, "http://my.box:8080", KEY, True) == ["local search", "your search server", "Brave", "DuckDuckGo"]
    assert order(monkeypatch, "http://my.box:8080", KEY, False)[0] == "your search server"
    assert order(monkeypatch, "", KEY, False) == ["Brave", "DuckDuckGo"]
    assert order(monkeypatch, "", "", False) == ["DuckDuckGo"]
    assert order(monkeypatch, "ftp://nope", "", False) == ["DuckDuckGo"]  # not an http(s) address: ignored


def test_auto_falls_through_a_failing_engine_and_says_plainly_when_all_fail(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(webtools, "pick_engines", lambda own, key, local: [Fake("local search", fail=True), Fake("Brave")])
    assert "from Brave" in webtools.search("x")
    monkeypatch.setattr(webtools, "pick_engines", lambda own, key, local: [Fake("local search", fail=True), Fake("DuckDuckGo", fail=True)])
    out = webtools.search("x")
    assert out.startswith("Search failed.") and "local search: down" in out and "DuckDuckGo: down" in out and "Settings > Tools > Search engine" in out


def test_search_with_nothing_set_goes_to_duckduckgo_and_names_the_setup(monkeypatch: pytest.MonkeyPatch) -> None:
    class Blocked(Engine):
        name = "DuckDuckGo"

        def search(self, query: str, count: int) -> list[Result]:
            raise WebError("asked for a human check")

    monkeypatch.setattr(webtools, "DuckDuckGo", lambda fetcher: Blocked())
    out = webtools.search("x", local=lambda: False)
    assert "human check" in out and "Brave API key" in out


# ---------------------------------------------------------------- routes


@pytest.fixture()
def api(tmp_path: Path, monkeypatch: pytest.MonkeyPatch):
    monkeypatch.setattr(webtools, "local_up", lambda url=webtools.LOCAL_SEARCH_URL: False)
    prefs, keychain = Prefs(tmp_path / "prefs.json"), MemoryKeychain()
    server = make_server(Store(str(tmp_path / "c.db")), 0, {UI_ORIGIN}, prefs=prefs, keychain=keychain)
    threading.Thread(target=server.serve_forever, daemon=True).start()
    base = f"http://127.0.0.1:{server.server_address[1]}"
    with urllib.request.urlopen(urllib.request.Request(base + "/api/ui-token", headers=UI_HEADERS), timeout=10) as r:
        page = json.loads(r.read())["token"]

    def call(method: str, body: object | None = None, token: str | None = page) -> tuple[int, dict[str, object], str]:
        headers = {"content-type": "application/json"}
        if token is not None:
            headers["x-margin-ui"] = token
        data = None if body is None else json.dumps(body).encode()
        try:
            with urllib.request.urlopen(urllib.request.Request(base + "/api/search/config", data=data, headers=headers, method=method), timeout=10) as r:
                raw = r.read()
                return r.status, json.loads(raw), raw.decode()
        except urllib.error.HTTPError as e:
            raw = e.read()
            return e.code, json.loads(raw), raw.decode()

    yield call, prefs, keychain
    server.shutdown()


def test_config_get_shape_and_post_needs_the_page_token(api) -> None:
    call, prefs, keychain = api
    code, reply, _ = call("GET", token=None)
    assert code == 200 and reply == {"engine": "duckduckgo", "local": {"running": False}, "own": "", "brave": {"configured": False}}
    assert call("POST", {"ownUrl": "http://a.example"}, token=None)[0] == 403
    assert call("POST", {"ownUrl": "http://a.example"}, token="wrong")[0] == 403
    assert call("POST", {"braveKey": KEY}, token=None)[0] == 403
    assert prefs.all() == {} and keychain.get(*webtools.BRAVE_KEYCHAIN) is None


def test_own_url_validation_allows_private_addresses(api) -> None:
    call, prefs, _ = api
    for bad in ("file:///etc/passwd", "ftp://x", "not a url", "http://user:pw@host/", "http://host:99999/", 5):
        assert call("POST", {"ownUrl": bad})[0] == 400, bad
    assert prefs.all() == {}
    for good in ("http://192.168.1.20:8080", "http://localhost:8888/", "https://search.example.org"):
        code, reply, _ = call("POST", {"ownUrl": good})
        assert code == 200 and reply["own"] == good and reply["engine"] == "own"
        assert prefs.all()[webtools.SEARCH_URL_PREF] == good
    assert call("POST", {"ownUrl": ""})[1]["own"] == ""


def test_brave_key_goes_to_the_keychain_and_is_never_returned_or_logged(api, caplog: pytest.LogCaptureFixture, capfd: pytest.CaptureFixture[str]) -> None:
    call, prefs, keychain = api
    with caplog.at_level(logging.DEBUG):
        code, reply, raw = call("POST", {"braveKey": KEY})
        gets = [call("GET", token=None)[2], call("GET")[2], raw]
    assert code == 200 and reply["brave"] == {"configured": True} and reply["engine"] == "brave"
    assert keychain.get(*webtools.BRAVE_KEYCHAIN) == KEY
    assert KEY not in json.dumps(prefs.all()) and not any(KEY in g for g in gets)
    seen = capfd.readouterr()
    assert KEY not in caplog.text and KEY not in seen.out and KEY not in seen.err
    assert call("POST", {"braveKey": "short"})[0] == 400 and call("POST", {"braveKey": "has space in it 1234"})[0] == 400
    assert keychain.get(*webtools.BRAVE_KEYCHAIN) == KEY  # a bad key does not replace the good one
    code, reply, _ = call("POST", {"clearBrave": True})
    assert reply["brave"] == {"configured": False} and keychain.get(*webtools.BRAVE_KEYCHAIN) is None
