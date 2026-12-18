"""The shared connector health check (connectors/health.py) and GET /api/connectors/health, against a fake MCP server and a
fake Google on 127.0.0.1 with throwaway ports. Never the live store, 8123 or 8124."""

import json
import threading
import urllib.request
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

import pytest

from chatstore.connectors.health import STATUSES, HealthChecker
from chatstore.db import Store
from chatstore.google import GoogleAccounts
from chatstore.keychain import MemoryKeychain
from chatstore.server import make_server

from fake_google import FakeGoogle
from fake_mcp import FakeMcp, prefs_with
from google_rig import CLIENT
from test_google import BOTH, Clock, build, connect, with_client


@pytest.fixture
def mcp():
    fake = FakeMcp()
    yield fake
    fake.stop()


@pytest.fixture
def fake():
    google = FakeGoogle()
    yield google
    google.close()


def entry(fake, id="srv1", name="Notes server", **extra):
    return {"id": id, "name": name, "url": fake.url, "enabled": True, **extra}


def by_id(items):
    return {h["id"]: h for h in items}


def checker(google=None, prefs=None, clock=None, **kw):
    return HealthChecker(google, lambda: prefs or {}, frozenset(), clock=clock or Clock(), **kw)


class Garbage(ThreadingHTTPServer):
    """Answers every POST with text that is not an MCP reply (a server the app cannot read)."""

    daemon_threads = True

    def __init__(self) -> None:
        class Handler(BaseHTTPRequestHandler):
            def log_message(self, *args: object) -> None:
                pass

            def do_POST(self) -> None:  # noqa: N802
                body = b"<html>hello</html>"
                self.send_response(200)
                self.send_header("content-type", "text/html")
                self.send_header("content-length", str(len(body)))
                self.end_headers()
                self.wfile.write(body)

        super().__init__(("127.0.0.1", 0), Handler)
        threading.Thread(target=self.serve_forever, daemon=True).start()

    @property
    def url(self) -> str:
        return f"http://127.0.0.1:{self.server_port}/mcp"


def test_the_six_statuses_are_the_plans_words():
    assert STATUSES == ("connected", "sign_in_expired", "not_responding", "needs_setup", "stopped", "failed")


def test_a_working_mcp_server_is_connected(mcp):
    result = by_id(checker(prefs=prefs_with(entry(mcp))).check_all())["mcp:srv1"]
    assert result["status"] == "connected"
    assert result["checkedAt"] == 1_800_000_000.0 and result["message"]
    assert [r["body"]["method"] for r in mcp.requests if r["method"] == "POST"][0] == "initialize"


def test_a_server_that_refuses_the_key_is_sign_in_expired(mcp):
    mcp.need_header = ("authorization", "Bearer good")
    prefs = prefs_with(entry(mcp, headers=json.dumps({"authorization": "Bearer old"})))
    assert by_id(checker(prefs=prefs).check_all())["mcp:srv1"]["status"] == "sign_in_expired"


def test_a_server_that_is_not_running_is_not_responding(mcp):
    mcp.stop()
    assert by_id(checker(prefs=prefs_with(entry(mcp))).check_all())["mcp:srv1"]["status"] == "not_responding"


def test_a_slow_server_is_not_responding(mcp):
    mcp.delay = 3
    result = by_id(checker(prefs=prefs_with(entry(mcp)), seconds=0.5).check_all())["mcp:srv1"]
    assert result["status"] == "not_responding"


def test_a_server_whose_reply_cannot_be_read_failed():
    garbage = Garbage()
    try:
        result = by_id(checker(prefs=prefs_with({"id": "g1", "name": "G", "url": garbage.url, "enabled": True})).check_all())["mcp:g1"]
        assert result["status"] == "failed"
    finally:
        garbage.shutdown()
        garbage.server_close()


def test_a_server_turned_off_is_stopped_on_purpose_and_is_never_contacted(mcp):
    result = by_id(checker(prefs=prefs_with(entry(mcp, enabled=False))).check_all())["mcp:srv1"]
    assert result["status"] == "stopped"
    assert mcp.requests == []


def test_a_required_header_left_empty_needs_setup_and_is_not_contacted(mcp):
    prefs = prefs_with(entry(mcp, headers=json.dumps({"authorization": ""})))
    assert by_id(checker(prefs=prefs).check_all())["mcp:srv1"]["status"] == "needs_setup"
    assert mcp.requests == []


def test_a_chat_only_server_is_left_out_not_guessed():
    prefs = prefs_with({"id": "w1", "name": "W", "url": "wss://example.com/x", "enabled": True})
    assert checker(prefs=prefs).check_all() == []


def test_a_secret_header_value_never_appears_in_a_reply(mcp):
    needle = "tok-very-secret-123"  # made-up header value, not a credential
    mcp.need_header = ("authorization", "Bearer other")
    prefs = prefs_with(entry(mcp, headers=json.dumps({"authorization": f"Bearer {needle}"})))
    assert needle not in json.dumps(checker(prefs=prefs).check_all())


def test_google_accounts_connected_expired_and_missing_client(fake):
    google = build(fake)
    connect(google, fake, "ok@x.com")
    connect(google, fake, "old@x.com")
    del fake.refresh_tokens["rt-old@x.com"]  # Google no longer accepts this sign-in
    got = by_id(checker(google).check_all())
    assert got["google:ok@x.com"]["status"] == "connected"
    assert got["google:old@x.com"]["status"] == "sign_in_expired"
    assert "google" not in got
    google.remove_client()
    got = by_id(checker(google).check_all())
    assert got["google:ok@x.com"]["status"] == "needs_setup"


def test_google_with_no_client_file_and_no_account_is_one_needs_setup_entry():
    google = GoogleAccounts(MemoryKeychain())
    assert by_id(checker(google).check_all()) == {"google": {"id": "google", "status": "needs_setup", "checkedAt": 1_800_000_000.0,
                                                              "message": by_id(checker(google).check_all())["google"]["message"]}}


def test_google_with_a_client_file_and_no_account_has_no_entry(fake):
    assert checker(build(fake)).check_all() == []


def test_google_unreachable_is_not_responding(fake):
    google = build(fake)
    connect(google, fake, "a@x.com")
    fake.close()
    assert by_id(checker(google).check_all())["google:a@x.com"]["status"] == "not_responding"


def test_the_answer_is_kept_for_sixty_seconds(mcp):
    clock = Clock()
    health = checker(prefs=prefs_with(entry(mcp)), clock=clock)
    health.check_all()
    first = len([r for r in mcp.requests if r["method"] == "POST"])
    clock.t += 59
    health.check_all()
    assert len([r for r in mcp.requests if r["method"] == "POST"]) == first
    clock.t += 2
    health.check_all()
    assert len([r for r in mcp.requests if r["method"] == "POST"]) > first


def test_fresh_asks_again_inside_the_sixty_seconds(mcp):
    health = checker(prefs=prefs_with(entry(mcp)))
    health.check_all()
    first = len([r for r in mcp.requests if r["method"] == "POST"])
    health.check_all(fresh=True)
    assert len([r for r in mcp.requests if r["method"] == "POST"]) > first


def test_check_one_returns_that_connector_or_none(mcp):
    health = checker(prefs=prefs_with(entry(mcp)))
    assert health.check("mcp:srv1")["status"] == "connected"
    assert health.check("mcp:nope") is None


def test_the_http_route_lists_every_status_and_changes_nothing_else(mcp, fake, tmp_path):
    google = build(fake)
    connect(google, fake, "a@x.com")
    health = checker(google, prefs_with(entry(mcp)))
    server = make_server(Store(str(tmp_path / "c.db")), 0, google=google, health=health)
    threading.Thread(target=server.serve_forever, daemon=True).start()
    try:
        with urllib.request.urlopen(f"http://127.0.0.1:{server.server_port}/api/connectors/health") as reply:
            data = json.loads(reply.read())
        assert {h["id"]: h["status"] for h in data["health"]} == {"google:a@x.com": "connected", "mcp:srv1": "connected"}
    finally:
        server.shutdown()
        server.server_close()
