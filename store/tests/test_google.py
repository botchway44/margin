"""Google accounts: tokens, the read-only Gmail/Calendar tools, per-job enforcement, fingerprints and the HTTP routes.

A fake Google (fake_google.py) stands in for every endpoint; the Keychain is the in-memory one. No real account, no real Keychain.
"""

import json
import threading
import time
import urllib.error
import urllib.request
from pathlib import Path

import pytest

from chatstore.agent_run import AgentRunner
from chatstore.bridge import SignedInBrowser
from chatstore.db import Store
from chatstore.digest import output_read, outputs
from chatstore.google import CLIENT_SERVICE, MAX_BODY_CHARS, SERVICE, UNTRUSTED, Endpoints, GoogleAccounts, GoogleError
from chatstore.keychain import KeychainError, MemoryKeychain, SecurityKeychain
from chatstore.schedule import JobError, fingerprint
from chatstore.server import make_server

from fake_google import FakeGoogle, b64, text_message
from test_schedule import FakeModel, FakeSandbox, call, make, yes

CLIENT = "fake-123.apps.googleusercontent.com"
BOTH = ["calendar", "gmail"]
TOKEN = "t" * 32


def client_file(secret: str | None = "fake-secret-1", client_id: str = CLIENT) -> str:
    """What Google Cloud Console's "Download JSON" gives for a Desktop-app client (obviously fake values)."""
    installed = {"client_id": client_id, "project_id": "fake-project", "auth_uri": "https://accounts.google.com/o/oauth2/auth", "token_uri": "https://oauth2.googleapis.com/token",
                 "auth_provider_x509_cert_url": "https://www.googleapis.com/oauth2/v1/certs", "redirect_uris": ["http://localhost"]}
    if secret:
        installed["client_secret"] = secret
    return json.dumps({"installed": installed})


def with_client(google: GoogleAccounts, secret: str | None = "fake-secret-1") -> GoogleAccounts:
    google.set_client(client_file(secret))
    return google


class Clock:
    def __init__(self, t: float = 1_800_000_000.0) -> None:
        self.t = t

    def __call__(self) -> float:
        return self.t


@pytest.fixture()
def fake():
    google = FakeGoogle()
    yield google
    google.close()


def build(fake: FakeGoogle, clock: Clock | None = None, keychain: MemoryKeychain | None = None) -> GoogleAccounts:
    endpoints = Endpoints(token=f"{fake.base}/token", revoke=f"{fake.base}/revoke", gmail=f"{fake.base}/gmail/v1", calendar=f"{fake.base}/calendar/v3",
                          drive=f"{fake.base}/drive/v3", people=f"{fake.base}/v1", tasks=f"{fake.base}/tasks/v1", sheets=f"{fake.base}/v4")
    return with_client(GoogleAccounts(keychain or MemoryKeychain(), endpoints, clock or Clock(), test_hosts={fake.host}))


def connect(google: GoogleAccounts, fake: FakeGoogle, email: str, scopes=BOTH) -> str:
    refresh = fake.add_account(email)
    google.connect(email, refresh, scopes, CLIENT)
    return refresh


# ---- only googleapis.com, only https ----------------------------------------------------------------------------

def test_a_host_that_is_not_googleapis_is_refused_and_nothing_is_sent(fake):
    for bad in ("https://evil.example/token", "http://oauth2.googleapis.com/token", "https://googleapis.com.evil.example/x", "https://evil.example/?x=.googleapis.com"):
        google = with_client(GoogleAccounts(MemoryKeychain(), Endpoints(token=bad, revoke=bad, gmail=bad, calendar=bad)))  # production rules: no test host
        google.connect("a@x.com", "refresh-token-1", BOTH, CLIENT)
        with pytest.raises(GoogleError, match="only https calls to googleapis.com"):
            google.gmail_search("a@x.com", "x")
    assert fake.requests == []
    # even the fake's own address is refused unless a TEST names it
    plain = with_client(GoogleAccounts(MemoryKeychain(), Endpoints(token=f"{fake.base}/token")))
    plain.connect("a@x.com", fake.add_account("a@x.com"), BOTH, CLIENT)
    with pytest.raises(GoogleError, match="only https calls"):
        plain.gmail_search("a@x.com", "x")
    assert fake.requests == []


def test_the_production_endpoints_are_the_real_https_googleapis_urls():
    e = Endpoints()
    assert e.token == "https://oauth2.googleapis.com/token" and e.revoke == "https://oauth2.googleapis.com/revoke"
    assert e.gmail.startswith("https://gmail.googleapis.com/") and e.calendar.startswith("https://www.googleapis.com/")


def test_a_redirect_is_never_followed(fake):
    google = build(fake)
    connect(google, fake, "a@x.com")
    status, _ = google._send(urllib.request.Request(f"{fake.base}/auth?redirect_uri=https://evil.example/&state=s"))  # the fake answers 302 here
    assert status == 302
    assert [r["path"] for r in fake.requests] == ["/auth"]  # evil.example was not asked


# ---- tokens -----------------------------------------------------------------------------------------------------

def test_the_access_token_is_renewed_on_demand_cached_and_renewed_60_seconds_early(fake):
    clock = Clock()
    google = build(fake, clock)
    connect(google, fake, "a@x.com")
    fake.expires_in = 3600
    first = google.access_token("a@x.com")
    assert google.access_token("a@x.com") == first and fake.minted == 1  # cached: no second call
    clock.t += 3600 - 61
    assert google.access_token("a@x.com") == first
    clock.t += 2  # now inside the last 60 seconds
    assert google.access_token("a@x.com") != first and fake.minted == 2
    form = [r for r in fake.requests if r["path"] == "/token"][0]["form"]
    assert form == {"client_id": CLIENT, "grant_type": "refresh_token"}  # the token itself is not echoed by the fake's log


def test_the_uploaded_client_secret_is_sent_with_token_calls_only_when_the_file_had_one(fake):
    google = build(fake)  # a file with a secret
    google.connect("a@x.com", fake.add_account("a@x.com"), BOTH, CLIENT)
    google.access_token("a@x.com")
    google.set_client(client_file(None))
    google.connect("a@x.com", fake.add_account("a@x.com", "rt-second-1"), BOTH, CLIENT)
    google.access_token("a@x.com")
    assert [r["has_secret"] for r in fake.requests if r["path"] == "/token"] == [True, False]


def test_invalid_grant_marks_the_account_as_needing_a_reconnect_and_it_stays_marked(fake):
    keychain = MemoryKeychain()
    google = build(fake, keychain=keychain)
    refresh = connect(google, fake, "a@x.com")
    del fake.refresh_tokens[refresh]  # Google no longer accepts it
    with pytest.raises(GoogleError, match="needs reconnecting") as error:
        google.gmail_search("a@x.com", "x")
    assert error.value.reconnect == "a@x.com"
    assert google.accounts()[0]["needsReconnect"] is True
    asked = len(fake.requests)
    with pytest.raises(GoogleError, match="needs reconnecting"):
        google.calendar_list("a@x.com")
    assert len(fake.requests) == asked  # it does not keep asking Google
    assert build(fake, keychain=keychain).accounts()[0]["needsReconnect"] is True  # a new process (the app was restarted) still knows
    connect(google, fake, "a@x.com")  # connecting again replaces the token and clears the mark
    assert google.accounts()[0]["needsReconnect"] is False


def test_other_token_errors_are_not_treated_as_a_revoked_account(fake):
    google = build(fake)
    google.connect("a@x.com", "not-known-to-google", BOTH, CLIENT)
    fake.refresh_tokens.clear()
    # the fake answers invalid_grant for an unknown token, so use a dead endpoint instead for a different failure
    dead = with_client(GoogleAccounts(MemoryKeychain(), Endpoints(token="http://127.0.0.1:1/token"), test_hosts={"127.0.0.1:1"}))
    dead.connect("a@x.com", "refresh-token-1", BOTH, CLIENT)
    with pytest.raises(GoogleError, match="could not reach Google") as error:
        dead.access_token("a@x.com")
    assert error.value.reconnect is None and dead.accounts()[0]["needsReconnect"] is False


# ---- accounts ---------------------------------------------------------------------------------------------------

def test_accounts_show_no_secret_of_any_kind(fake):
    keychain = MemoryKeychain()
    google = build(fake, keychain=keychain)
    google.set_client(client_file("client-SECRET-2"))
    google.connect("A@X.com", "refresh-SECRET-1", ["https://www.googleapis.com/auth/gmail.readonly", "openid", "email"], CLIENT)
    listing = google.accounts()
    assert listing == [{"email": "a@x.com", "scopes": ["gmail"], "needsReconnect": False, "connectedAt": 1_800_000_000}]
    text = json.dumps(listing) + google.describe()
    assert "SECRET" not in text and CLIENT not in text and "SECRET" not in json.dumps(google.client_info(full=True))
    assert "SECRET" in keychain.get(SERVICE, "a@x.com") and "client-SECRET-2" in keychain.get(CLIENT_SERVICE, "client")  # in the keychain, and only there


def test_two_accounts_at_once_and_disconnecting_one_leaves_the_other(fake):
    google = build(fake)
    ra = connect(google, fake, "a@x.com")
    connect(google, fake, "b@y.com", ["calendar"])
    assert [(a["email"], a["scopes"]) for a in google.accounts()] == [("a@x.com", BOTH), ("b@y.com", ["calendar"])]
    fake.mail["a@x.com"] = [text_message("m1", "bank@x.com", "Hi", "hello")]
    assert "m1" in google.gmail_search("a@x.com", "hello")
    assert google.disconnect("A@x.com") is True
    assert ra in fake.revoked  # revoked at Google
    assert [a["email"] for a in google.accounts()] == ["b@y.com"]
    with pytest.raises(GoogleError, match="not connected. Connected accounts: b@y.com"):
        google.gmail_search("a@x.com", "hello")
    assert google.disconnect("a@x.com") is False
    assert google.calendar_list("b@y.com").startswith(UNTRUSTED)


def test_disconnect_deletes_the_token_even_if_google_cannot_be_reached():
    keychain = MemoryKeychain()
    google = with_client(GoogleAccounts(keychain, Endpoints(revoke="http://127.0.0.1:1/revoke"), test_hosts={"127.0.0.1:1"}))
    google.connect("a@x.com", "refresh-token-1", BOTH, CLIENT)
    assert google.disconnect("a@x.com") is True
    assert keychain.get(SERVICE, "a@x.com") is None and google.accounts() == []


def test_a_connect_with_nothing_useful_is_refused(fake):
    google = build(fake)
    with pytest.raises(GoogleError):
        google.connect("not-an-email", "refresh-token-1", BOTH, CLIENT)
    with pytest.raises(GoogleError, match="no Gmail, Calendar, Drive"):
        google.connect("a@x.com", "refresh-token-1", ["openid", "email"], CLIENT)
    with pytest.raises(GoogleError, match="refresh token"):
        google.connect("a@x.com", "", BOTH, CLIENT)
    with pytest.raises(GoogleError, match="different Google client"):
        google.connect("a@x.com", "refresh-token-1", BOTH, "other-1.apps.googleusercontent.com")
    with pytest.raises(GoogleError, match="upload the Google client file"):
        GoogleAccounts(MemoryKeychain()).connect("a@x.com", "refresh-token-1", BOTH, CLIENT)


# ---- the tools ----------------------------------------------------------------------------------------------------

def test_gmail_search_returns_headers_and_snippets_marked_untrusted_and_caps_the_count(fake):
    google = build(fake)
    connect(google, fake, "a@x.com")
    fake.mail["a@x.com"] = [text_message(f"m{i}", "Bank <bank@x.com>", f"Statement {i}", "Your statement is ready", "Your statement is ready") for i in range(30)]
    out = google.gmail_search("a@x.com", "statement", max_results=500)
    assert out.startswith(UNTRUSTED)
    assert out.count("id: m") == 20  # the cap
    assert "from: Bank <bank@x.com>" in out and "subject: Statement 3" in out and "date: Sun, 6 Dec 2026" in out and "snippet: Your statement is ready" in out
    listing = [r for r in fake.requests if r["path"] == "/gmail/v1/users/me/messages"][0]
    assert listing["query"]["maxResults"] == "20" and listing["query"]["q"] == "statement"
    assert all(r["auth"].startswith("Bearer at-") and "at-" not in json.dumps(r["query"]) for r in fake.requests if r.get("auth"))  # tokens ride in the header only
    assert "No messages" in google.gmail_search("a@x.com", "no-such-word")
    with pytest.raises(GoogleError, match="needs query"):
        google.gmail_search("a@x.com", "  ")


def test_gmail_read_decodes_base64url_prefers_plain_text_and_handles_multipart(fake):
    google = build(fake)
    connect(google, fake, "a@x.com")
    body = "Café → ?>>> and ~~~ ok"  # makes '-' and '_' in base64url
    assert "-" in b64(body.encode()) or "_" in b64(body.encode())
    multipart = {"id": "mp", "payload": {"mimeType": "multipart/alternative", "headers": [{"name": "From", "value": "s@x.com"}, {"name": "Subject", "value": "Multi"}],
                 "body": {}, "parts": [{"mimeType": "text/html", "body": {"data": b64(b"<p>HTML <b>version</b></p>")}},
                                       {"mimeType": "multipart/related", "body": {}, "parts": [{"mimeType": "text/plain", "body": {"data": b64(body.encode())}}]}]}}
    html_only = {"id": "ho", "payload": {"mimeType": "text/html", "headers": [{"name": "Subject", "value": "Pretty"}],
                 "body": {"data": b64(b"<html><head><style>p{x:y}</style><title>T</title></head><body><script>evil()</script><p>Hello &amp; welcome</p><div>Line two<br>three</div></body></html>")}}}
    fake.mail["a@x.com"] = [multipart, html_only]
    plain = google.gmail_read("a@x.com", "mp")
    assert plain.startswith(UNTRUSTED) and body in plain and "HTML" not in plain and "subject: Multi" in plain
    html = google.gmail_read("a@x.com", "ho")
    assert "Hello & welcome" in html and "Line two" in html and "three" in html
    assert "evil()" not in html and "<p>" not in html and "p{x:y}" not in html
    with pytest.raises(GoogleError, match="needs id"):
        google.gmail_read("a@x.com", "../../etc")
    with pytest.raises(GoogleError, match="Google answered 404"):
        google.gmail_read("a@x.com", "nope")


def test_gmail_read_shortens_a_very_long_message_and_keeps_the_rest_readable(fake):
    google = build(fake)
    connect(google, fake, "a@x.com")
    fake.mail["a@x.com"] = [text_message("big", "s@x.com", "Long", "x" * 50_000)]
    out = google.gmail_read("a@x.com", "big")
    body = out.split("\n\n", 1)[1]
    assert "x" * MAX_BODY_CHARS not in body and "not shown" in body and "[full text: output_read id=" in body
    ident = body.split("output_read id=")[1].split("]")[0]
    assert output_read(ident, 49_000, 5000).split("\n[")[0].count("x") == 1000  # the cut part is reachable
    assert not list(outputs().root.glob("*"))  # a message is private: it never reached the disk


def test_calendar_list_gives_start_end_title_location_and_no_attendees(fake):
    clock = Clock(1_800_000_000.0)
    google = build(fake, clock)
    connect(google, fake, "a@x.com")
    fake.events["a@x.com"] = [
        {"summary": "Dentist", "location": "Osu", "start": {"dateTime": "2027-01-15T09:00:00Z"}, "end": {"dateTime": "2027-01-15T10:00:00Z"},
         "attendees": [{"email": "secret.person@x.com"}], "organizer": {"email": "boss@x.com"}},
        {"summary": "Holiday", "start": {"date": "2027-01-16"}, "end": {"date": "2027-01-17"}}]
    out = google.calendar_list("a@x.com", days_ahead=999)
    assert out.startswith(UNTRUSTED) and "title: Dentist" in out and "location: Osu" in out and "start: 2027-01-15T09:00:00Z" in out and "start: 2027-01-16" in out
    assert "secret.person" not in out and "boss@x.com" not in out
    query = [r for r in fake.requests if r["path"].endswith("/events")][0]["query"]
    assert query["timeMin"] == "2027-01-15T08:00:00Z" and query["timeMax"] == "2027-02-14T08:00:00Z"  # now, and now + the 30-day cap
    assert query["singleEvents"] == "true"


def test_scopes_that_were_not_granted_are_refused(fake):
    google = build(fake)
    connect(google, fake, "cal@x.com", ["calendar"])
    connect(google, fake, "mail@x.com", ["gmail"])
    with pytest.raises(GoogleError, match="did not allow Gmail"):
        google.gmail_search("cal@x.com", "x")
    with pytest.raises(GoogleError, match="did not allow Calendar"):
        google.calendar_list("mail@x.com")
    assert "can read Calendar (read-only)" in google.describe() and "can read Gmail (read-only)" in google.describe()


def test_a_non_connected_account_gets_an_error_listing_the_connected_ones(fake):
    google = build(fake)
    connect(google, fake, "a@x.com")
    with pytest.raises(GoogleError, match="z@x.com is not connected. Connected accounts: a@x.com"):
        google.run_tool("gmail_search", {"account": "z@x.com", "query": "x"})
    with pytest.raises(GoogleError, match="one of the connected emails: a@x.com"):
        google.run_tool("gmail_search", {"query": "x"})


# ---- a job reads only the accounts it lists ---------------------------------------------------------------------

def script(*tool_calls, final="done"):
    return [{"content": "", "tool_calls": list(tool_calls)}, {"content": final}]


def test_a_job_can_read_only_the_accounts_it_lists_and_the_refusal_is_in_the_runner(fake):
    google = build(fake)
    connect(google, fake, "a@x.com")
    connect(google, fake, "b@y.com")
    fake.mail["a@x.com"] = [text_message("ma", "s@x.com", "For A", "alpha body")]
    fake.mail["b@y.com"] = [text_message("mb", "s@y.com", "For B", "beta body")]
    model = FakeModel(script(call("gmail_search", {"account": "a@x.com", "query": "alpha"}, "1"), call("gmail_search", {"account": "b@y.com", "query": "beta"}, "2"),
                             call("google_accounts", {}, "3")))
    runner = AgentRunner(model.url, FakeSandbox(), None, google=google)
    result = runner({"id": "j-00000001", "name": "mail", "prompt": "p", "googleAccounts": ["a@x.com"]}, lambda: False)
    assert result.status == "ok"
    ok, refused, listing = result.steps
    assert ok["ok"] is True and "For A" in ok["result"]
    assert refused["ok"] is False and "not one this job may use" in refused["result"] and "For B" not in refused["result"]
    assert "a@x.com" in listing["result"] and "b@y.com" not in listing["result"]
    assert all(r["auth"] != "" and fake.access_tokens[r["auth"].removeprefix("Bearer ")] == "a@x.com" for r in fake.requests if r["path"].startswith("/gmail"))  # b's token was never even used
    names = [t["function"]["name"] for t in model.requests[0]["tools"]]
    assert {"gmail_search", "gmail_read", "calendar_list", "google_accounts"} <= set(names)
    assert "a@x.com" in model.requests[0]["messages"][0]["content"] and "b@y.com" not in model.requests[0]["messages"][0]["content"]


def test_a_job_with_no_google_accounts_has_no_google_tools_and_cannot_call_them(fake):
    google = build(fake)
    connect(google, fake, "a@x.com")
    model = FakeModel(script(call("gmail_search", {"account": "a@x.com", "query": "x"})))
    runner = AgentRunner(model.url, FakeSandbox(), None, google=google)
    result = runner({"id": "j-00000002", "name": "plain", "prompt": "p"}, lambda: False)
    assert result.steps[0]["ok"] is False and "Unknown tool" in result.steps[0]["result"]
    assert not any(t["function"]["name"] in ("gmail_search", "gmail_read", "calendar_list", "google_accounts") for t in model.requests[0]["tools"])
    assert not any(r["path"].startswith("/gmail") for r in fake.requests)
    assert not any(t["function"]["name"] == "gmail_search" for t in AgentRunner(model.url, None, None).tools([{"connector": "google", "accounts": ["a@x.com"]}]))  # no Google object at all: nothing to offer either


def test_a_run_cannot_use_a_scope_the_account_was_not_given(fake):
    google = build(fake)
    connect(google, fake, "a@x.com", ["calendar"])
    model = FakeModel(script(call("gmail_search", {"account": "a@x.com", "query": "x"})))
    result = AgentRunner(model.url, None, None, google=google)({"id": "j-00000003", "name": "n", "prompt": "p", "googleAccounts": ["a@x.com"]}, lambda: False)
    assert result.steps[0]["ok"] is False and "did not allow Gmail" in result.steps[0]["result"]


def test_a_run_whose_account_needs_reconnecting_hands_over_a_question(fake):
    google = build(fake)
    refresh = connect(google, fake, "a@x.com")
    del fake.refresh_tokens[refresh]
    model = FakeModel(script(call("gmail_search", {"account": "a@x.com", "query": "x"}, "1"), call("calendar_list", {"account": "a@x.com"}, "2")))
    result = AgentRunner(model.url, None, None, google=google)({"id": "j-00000004", "name": "n", "prompt": "p", "googleAccounts": ["a@x.com"]}, lambda: False)
    assert [s["ok"] for s in result.steps] == [False, False]
    assert len(result.handovers) == 1  # once, not once per call
    hand = result.handovers[0]
    assert hand["needs"] == "input" and hand["title"] == "Reconnect a@x.com" and "Settings > Connectors" in hand["note"]


# ---- fingerprints and approval ----------------------------------------------------------------------------------

def test_the_fingerprint_vectors_cover_google_accounts_and_old_jobs_keep_theirs():
    vectors = json.loads((Path(__file__).parent / "fingerprint-vectors.json").read_text())
    assert any(v["job"].get("googleAccounts") for v in vectors)
    for item in vectors:
        assert fingerprint(item["job"]) == item["fingerprint"]
    base = vectors[0]["job"]
    assert fingerprint({**base, "googleAccounts": []}) == fingerprint(base)  # an empty list adds nothing
    assert fingerprint({**base, "googleAccounts": ["a@x.com"]}) != fingerprint(base)
    assert fingerprint({**base, "googleAccounts": ["B@y.com", "a@x.com"]}) == fingerprint({**base, "googleAccounts": ["a@x.com", "b@y.com"]})  # order and case do not matter
    assert fingerprint({**base, "googleAccounts": ["a@x.com"]}) != fingerprint({**base, "googleAccounts": ["a@x.com", "b@y.com"]})


def google_of(job):
    return next((g["accounts"] for g in job["access"] if g["connector"] == "google"), [])


def test_changing_a_jobs_google_accounts_voids_its_approval(tmp_path):
    sched, _, _, _ = make(tmp_path)
    job = yes(sched, sched.create("mail", "check", "every 1h", legacy={"googleAccounts": ["B@y.com", "a@x.com"]})["id"])
    assert google_of(job) == ["a@x.com", "b@y.com"] and job["approved"] is True
    assert sched.update(job["id"], legacy={"googleAccounts": ["b@y.com", "A@x.com"]})["approved"] is True  # the same list
    narrower = sched.update(job["id"], legacy={"googleAccounts": ["a@x.com"]})
    assert narrower["approved"] is False and narrower["nextRun"] is None
    yes(sched, job["id"])
    assert sched.update(job["id"], legacy={"googleAccounts": []})["approved"] is False
    with pytest.raises(JobError, match="at most 5"):
        sched.create("x", "p", "every 1h", legacy={"googleAccounts": [f"u{i}@x.com" for i in range(6)]})
    for bad in ("a@x.com", [1], ["nope"], [""]):
        with pytest.raises(JobError, match="googleAccounts"):
            sched.create("x", "p", "every 1h", legacy={"googleAccounts": bad})
    assert google_of(sched.create("x", "p", "every 1h")) == []


def test_a_file_edit_that_adds_an_account_voids_the_old_approval(tmp_path):
    sched, _, _, _ = make(tmp_path)
    job = yes(sched, sched.create("mail", "check", "every 1h")["id"])
    sched.book.update(job["id"], googleAccounts=["a@x.com"])  # someone edits jobs.json
    assert sched._ok(sched.book.get(job["id"])) is False


# ---- over HTTP --------------------------------------------------------------------------------------------------

UI_ORIGIN = "http://127.0.0.1:8123"
UI_HEADERS = {"Origin": UI_ORIGIN, "Sec-Fetch-Site": "same-site"}


def ui_token(base: str) -> str:
    request = urllib.request.Request(base + "/api/ui-token", headers=UI_HEADERS)
    with urllib.request.urlopen(request, timeout=10) as response:
        return json.loads(response.read())["token"]


def test_the_routes_never_return_tokens_and_there_is_no_raw_connect_route(fake, tmp_path):
    google = build(fake)
    bridge = SignedInBrowser()
    server = make_server(Store(str(tmp_path / "c.db")), 0, {UI_ORIGIN}, bridge=bridge, google=google)
    threading.Thread(target=server.serve_forever, daemon=True).start()
    base = f"http://127.0.0.1:{server.server_port}"
    page = ui_token(base)

    def send(method, path, body=None, token=None):
        headers = {"content-type": "application/json", "x-margin-ui": page}
        if token:
            headers["x-bridge-token"] = token
        request = urllib.request.Request(base + path, json.dumps(body).encode() if body is not None else None, headers, method=method)
        try:
            with urllib.request.urlopen(request, timeout=10) as response:
                return response.status, json.loads(response.read())
        except urllib.error.HTTPError as error:
            return error.code, json.loads(error.read())

    try:
        # there is no raw "connect" route any more: a token can only come from a code Google itself exchanged
        assert send("POST", "/api/google/connect", {"email": "a@x.com", "refresh_token": "r" * 40}, TOKEN)[0] in (403, 404)
        bridge.hello(TOKEN)
        fake.add_account("a@x.com")
        fake.add_account("b@y.com")
        google.connect("a@x.com", fake.add_account("a@x.com"), ["https://www.googleapis.com/auth/gmail.readonly"], CLIENT)
        google.connect("b@y.com", fake.add_account("b@y.com"), ["calendar"], CLIENT)
        status, listing = send("GET", "/api/google/accounts")
        assert status == 200 and [(a["email"], a["scopes"], a["needsReconnect"]) for a in listing["accounts"]] == [("a@x.com", ["gmail"], False), ("b@y.com", ["calendar"], False)]
        text = json.dumps(listing)
        assert "refresh" not in text and "fake-secret-1" not in text and "rt-" not in text and CLIENT not in text
        fake.mail["a@x.com"] = [text_message("m1", "s@x.com", "Subj", "body")]
        status, tool = send("POST", "/api/google/tool", {"tool": "gmail_search", "args": {"account": "a@x.com", "query": "body"}})
        assert status == 200 and "Subj" in tool["text"] and tool["text"].startswith(UNTRUSTED)
        status, nope = send("POST", "/api/google/tool", {"tool": "gmail_search", "args": {"account": "q@x.com", "query": "x"}})
        assert status == 400 and "Connected accounts: a@x.com, b@y.com" in nope["error"]
        assert send("POST", "/api/google/tool", {"tool": "rm_rf", "args": {}})[0] == 400
        assert send("POST", "/api/google/disconnect", {"email": "a@x.com"}) == (200, {"disconnected": True})
        assert [a["email"] for a in send("GET", "/api/google/accounts")[1]["accounts"]] == ["b@y.com"]
        assert send("POST", "/api/google/disconnect", {"email": "bad"})[0] == 400
    finally:
        server.shutdown()


def test_google_routes_are_off_without_the_feature(tmp_path):
    server = make_server(Store(str(tmp_path / "c.db")), 0)
    threading.Thread(target=server.serve_forever, daemon=True).start()
    try:
        with pytest.raises(urllib.error.HTTPError) as error:
            urllib.request.urlopen(f"http://127.0.0.1:{server.server_port}/api/google/accounts", timeout=5)
        assert error.value.code == 404
    finally:
        server.shutdown()


# ---- the keychain layer -----------------------------------------------------------------------------------------

def test_the_keychain_layer_refuses_names_a_command_line_could_misread():
    keychain = SecurityKeychain(binary="/nonexistent/security")
    for bad in ("a b@x.com", 'a"@x.com', "a;b@x.com", "", "a\n@x.com"):
        with pytest.raises(KeychainError, match="characters"):
            keychain.set("margin-google", bad, "v")
    with pytest.raises(KeychainError, match="did not answer"):
        keychain.get("margin-google", "a@x.com")  # a missing `security` is an error, not a crash


def test_the_memory_keychain_is_a_dict_and_never_a_file(tmp_path, monkeypatch):
    monkeypatch.chdir(tmp_path)
    keychain = MemoryKeychain()
    keychain.set("s", "a@x.com", "v")
    assert keychain.get("s", "a@x.com") == "v" and MemoryKeychain().get("s", "a@x.com") is None
    keychain.delete("s", "a@x.com")
    assert keychain.get("s", "a@x.com") is None and list(tmp_path.iterdir()) == []


# ---- finishing a sign-in (the store trades the code, so the secret and the refresh token stay here) -------------

def grant(fake: FakeGoogle, verifier: str, redirect: str, email: str = "new@x.com", code: str = "code-9") -> str:
    import hashlib
    fake.codes[code] = {"challenge": b64(hashlib.sha256(verifier.encode()).digest()), "method": "S256", "redirect": redirect, "client_id": CLIENT,
                        "scope": "openid email https://www.googleapis.com/auth/gmail.readonly", "email": email}
    return code


def test_exchange_trades_the_code_with_the_verifier_and_the_uploaded_secret_and_keeps_the_account(fake):
    google = build(fake)
    redirect = "http://127.0.0.1:50123/"
    done = google.exchange(grant(fake, "v" * 43, redirect), "v" * 43, redirect)
    assert done == {"email": "new@x.com", "scopes": ["gmail"]}  # only what was granted
    assert google.accounts()[0]["email"] == "new@x.com"
    exchange = [r for r in fake.requests if r["path"] == "/token"][0]
    assert exchange["form"]["client_id"] == CLIENT and exchange["has_secret"] is True and exchange["form"]["grant_type"] == "authorization_code"
    fake.mail["new@x.com"] = [text_message("m1", "s@x.com", "Hello", "body")]
    assert "Hello" in google.gmail_search("new@x.com", "body")  # the refresh token it got works


def test_exchange_refuses_a_bad_verifier_a_foreign_redirect_and_a_missing_client(fake):
    google = build(fake)
    redirect = "http://127.0.0.1:50123/"
    with pytest.raises(GoogleError, match="did not accept the sign-in"):
        google.exchange(grant(fake, "v" * 43, redirect), "w" * 43, redirect)
    for bad in ("https://evil.example/", "http://127.0.0.1.evil.example:5/", "http://localhost:5/", "http://127.0.0.1:5/path"):
        with pytest.raises(GoogleError, match="loopback"):
            google.exchange("c", "v", bad)
    with pytest.raises(GoogleError, match="upload the Google client file"):
        GoogleAccounts(MemoryKeychain()).exchange("c", "v", redirect)
    assert google.accounts() == []


def test_the_exchange_route_needs_the_pairing_token(fake, tmp_path):
    google = build(fake)
    bridge = SignedInBrowser()
    server = make_server(Store(str(tmp_path / "c.db")), 0, bridge=bridge, google=google)
    threading.Thread(target=server.serve_forever, daemon=True).start()
    redirect = "http://127.0.0.1:50123/"
    body = json.dumps({"code": grant(fake, "v" * 43, redirect), "verifier": "v" * 43, "redirect_uri": redirect}).encode()

    def post(token=None):
        headers = {"content-type": "application/json", **({"x-bridge-token": token} if token else {})}
        try:
            with urllib.request.urlopen(urllib.request.Request(f"http://127.0.0.1:{server.server_port}/api/google/exchange", body, headers, method="POST"), timeout=10) as r:
                return r.status, r.read().decode()
        except urllib.error.HTTPError as error:
            return error.code, error.read().decode()

    try:
        assert post()[0] == 403 and fake.requests == []
        bridge.hello(TOKEN)
        status, text = post(TOKEN)
        assert status == 200 and json.loads(text) == {"account": {"email": "new@x.com", "scopes": ["gmail"]}}
        assert "refresh" not in text and "fake-secret" not in text
    finally:
        server.shutdown()


# ---- the uploaded client file -----------------------------------------------------------------------------------

def edit(**changes):
    data = json.loads(client_file())
    data["installed"].update(changes)
    return json.dumps(data)


def test_a_desktop_client_file_is_accepted_and_only_safe_facts_are_shown():
    google = GoogleAccounts(MemoryKeychain())
    assert google.client_info() == {"configured": False, "projectId": "", "clientIdTail": ""}
    info = google.set_client(client_file())
    assert info == {"configured": True, "projectId": "fake-project", "clientIdTail": CLIENT[-12:]}
    assert google.client_info(full=True)["clientId"] == CLIENT and "clientId" not in info
    assert "fake-secret-1" not in json.dumps([info, google.client_info(full=True)])
    assert google.set_client(client_file(None))["configured"] is True  # a secret is optional


def test_a_web_client_file_and_other_odd_files_are_refused_with_a_reason():
    google = GoogleAccounts(MemoryKeychain())
    web = json.dumps({"web": json.loads(client_file())["installed"]})
    with pytest.raises(GoogleError) as error:
        google.set_client(web)
    assert str(error.value) == "This is a Web client. Create the OAuth client as 'Desktop app' and download that file."
    for bad in ("", "not json", "[]", "{}", json.dumps({"installed": []}), edit(client_id=""), edit(client_id="x.example.com"), edit(client_id=None),
                edit(client_id=".apps.googleusercontent.com"), edit(client_id="a b.apps.googleusercontent.com"), edit(client_secret=5)):
        with pytest.raises(GoogleError):
            google.set_client(bad)
    assert google.client_info()["configured"] is False  # nothing was kept


@pytest.mark.parametrize("key,value", [
    ("auth_uri", "https://evil.example/o/oauth2/auth"), ("token_uri", "https://evil.example/token"),
    ("auth_uri", "http://accounts.google.com/o/oauth2/auth"), ("token_uri", "http://oauth2.googleapis.com/token"),
    ("token_uri", "https://oauth2.googleapis.com.evil.example/token"), ("auth_uri", "https://accounts.google.com@evil.example/x"),
    ("token_uri", "https://www.googleapis.com/token"), ("auth_uri", "https://accounts.google.com:444/x"), ("token_uri", None)])
def test_a_client_file_that_points_anywhere_but_google_is_refused(key, value):
    google = GoogleAccounts(MemoryKeychain())
    with pytest.raises(GoogleError, match="Refused"):
        google.set_client(edit(**{key: value}))
    assert google.client_info()["configured"] is False


def test_an_oversize_client_file_is_refused():
    google = GoogleAccounts(MemoryKeychain())
    with pytest.raises(GoogleError, match="too big"):
        google.set_client(edit(note="x" * 30_000))


def test_replacing_the_client_asks_old_sign_ins_to_reconnect_and_removing_deletes_everything(fake):
    keychain = MemoryKeychain()
    google = build(fake, keychain=keychain)
    connect(google, fake, "a@x.com")
    assert google.access_token("a@x.com")
    google.set_client(client_file("s2", "fake-456.apps.googleusercontent.com"))
    assert google.client_info(full=True)["clientId"] == "fake-456.apps.googleusercontent.com"
    with pytest.raises(GoogleError, match="replaced") as error:
        google._access.clear()  # (forget the cached access token so the refresh is tried)
        google.access_token("a@x.com")
    assert error.value.reconnect == "a@x.com"
    assert google.remove_client() is True and google.remove_client() is False
    assert keychain.get(CLIENT_SERVICE, "client") is None and google.client_info()["configured"] is False
    with pytest.raises(GoogleError, match="removed"):
        google._access.clear()
        google.access_token("a@x.com")


def test_the_client_routes_keep_the_secret_in_the_keychain_and_never_return_it(fake, tmp_path, capfd):
    keychain = MemoryKeychain()
    google = GoogleAccounts(keychain, Endpoints(), test_hosts={fake.host})
    bridge = SignedInBrowser()
    server = make_server(Store(str(tmp_path / "c.db")), 0, {UI_ORIGIN}, bridge=bridge, google=google, prefs=None)
    threading.Thread(target=server.serve_forever, daemon=True).start()
    base = f"http://127.0.0.1:{server.server_port}"
    page = ui_token(base)

    def send(method, path, body=None, token=None):
        headers = {"content-type": "application/json", "x-margin-ui": page}
        if token:
            headers["x-bridge-token"] = token
        request = urllib.request.Request(base + path, body.encode() if isinstance(body, str) else None, headers, method=method)
        try:
            with urllib.request.urlopen(request, timeout=10) as response:
                return response.status, response.read().decode()
        except urllib.error.HTTPError as error:
            return error.code, error.read().decode()

    try:
        replies = [send("GET", "/api/google/client")]
        assert json.loads(replies[0][1]) == {"configured": False, "projectId": "", "clientIdTail": ""}
        status, text = send("POST", "/api/google/client", json.dumps({"web": {"client_id": CLIENT}}))
        assert status == 400 and "This is a Web client" in text
        assert send("POST", "/api/google/client", edit(token_uri="https://evil.example/t"))[0] == 400
        assert send("POST", "/api/google/client", " " * 25_000)[0] == 400  # oversize
        assert send("POST", "/api/google/client", " " * 2_000_000)[0] == 400  # a big one is answered, not reset
        status, text = send("POST", "/api/google/client", client_file())
        replies.append((status, text))
        assert status == 200 and json.loads(text)["clientIdTail"] == CLIENT[-12:]
        replies.append(send("GET", "/api/google/client"))
        assert "clientId" not in json.loads(replies[-1][1])  # the page-facing call stays minimal
        bridge.hello(TOKEN)
        status, text = send("GET", "/api/google/client", token=TOKEN)
        replies.append((status, text))
        assert json.loads(text)["clientId"] == CLIENT  # only with the pairing token
        assert send("GET", "/api/google/client", token="y" * 32)[0] == 403
        replies.append(send("GET", "/api/google/accounts"))
        assert all("fake-secret-1" not in body for _, body in replies)
        assert "fake-secret-1" in keychain.get(CLIENT_SERVICE, "client")
        assert send("POST", "/api/google/client/remove", "{}") == (200, '{"removed": true}')
        assert json.loads(send("GET", "/api/google/client")[1])["configured"] is False and keychain.get(CLIENT_SERVICE, "client") is None
    finally:
        server.shutdown()
    seen = capfd.readouterr()
    assert "fake-secret-1" not in seen.out + seen.err  # nothing logged it either


def test_no_file_in_the_repo_holds_a_real_looking_google_client_secret():
    """A downloaded client file (or token) must never be committed: real shapes are `GOCSPX-...` secrets and `<digits>-<hash>.apps.googleusercontent.com` ids.
    Obviously fake values (fake-123.apps.googleusercontent.com) are fine anywhere; realistic-looking test data belongs in tests/fixtures."""
    import re
    import subprocess

    root = Path(__file__).resolve().parents[2]
    shapes = re.compile(r"GOCSPX-[A-Za-z0-9_\-]{16,}|\b\d{6,}-[a-z0-9]{8,}\.apps\.googleusercontent\.com")
    listed = subprocess.run(["git", "ls-files", "-z", "--cached", "--others", "--exclude-standard"], cwd=root, capture_output=True, check=True).stdout.decode().split("\0")
    bad = []
    for name in filter(None, listed):
        path = root / name
        if "tests/fixtures/" in name or not path.is_file() or path.stat().st_size > 2_000_000 or path.name.startswith("client_secret"):
            if path.name.startswith("client_secret") and "tests/fixtures/" not in name:
                bad.append(name)
            continue
        try:
            if shapes.search(path.read_text(errors="ignore")):
                bad.append(name)
        except OSError:
            continue
    assert bad == [], f"these files look like they hold a Google client secret or client id: {bad}"


def test_a_job_that_reads_mail_may_also_hold_the_sandbox_and_web_tools(fake):
    runner = AgentRunner("http://127.0.0.1:1", sandbox=object(), headless=object(), google=build(fake), signed_in=object())
    plain = {t["function"]["name"] for t in runner.tools([{"connector": "web"}, {"connector": "sandbox"}])}
    mail = {t["function"]["name"] for t in runner.tools([{"connector": "google", "accounts": ["a@x.com"]}])}
    assert "sandbox_run" in plain and any(n.startswith("browser_") for n in plain)
    assert not ({"sandbox_run"} & mail) and not any(n.startswith("browser_") for n in mail)  # not granted: not offered
    assert {"gmail_search", "notify_me", "hand_over"} <= mail
    both = {t["function"]["name"] for t in runner.tools([{"connector": "google", "accounts": ["a@x.com"]}, {"connector": "web"}, {"connector": "sandbox"}])}
    assert {"gmail_search", "sandbox_run", "browser_open"} <= both  # the person decided: private data and outside tools may always be mixed


def test_nothing_from_the_google_tools_is_exported_to_phoenix():
    from chatstore import traces
    spans = []
    class Capture:
        def add(self, span): spans.append(span)
    old = traces._exporter
    traces._exporter = Capture()
    try:
        traces.emit_job_run({"id": "j-1", "name": "mail"}, {"started": 1.0, "finished": 2.0, "status": "ok", "trigger": "tick", "answer": "done",
                       "steps": [{"tool": "gmail_read", "args": {"id": "m1"}, "result": "SECRET MAIL BODY", "ok": True}]})
    finally:
        traces._exporter = old
    assert spans and "SECRET MAIL BODY" not in repr(spans)


# ---- the page token (x-margin-ui) -------------------------------------------------------------------------------
def raw(base, method, path, headers=None, body=None):
    request = urllib.request.Request(base + path, body, headers or {}, method=method)
    try:
        with urllib.request.urlopen(request, timeout=10) as response:
            return response.status, json.loads(response.read())
    except urllib.error.HTTPError as error:
        return error.code, json.loads(error.read())


def test_the_page_token_is_given_only_to_the_apps_own_origin_and_the_four_routes_need_it(fake, tmp_path):
    google = build(fake)
    connect(google, fake, "a@x.com")
    server = make_server(Store(str(tmp_path / "c.db")), 0, {UI_ORIGIN}, bridge=SignedInBrowser(), google=google)
    threading.Thread(target=server.serve_forever, daemon=True).start()
    base = f"http://127.0.0.1:{server.server_port}"
    try:
        # who may fetch it
        assert raw(base, "GET", "/api/ui-token")[0] == 403  # no Origin at all (a script or curl)
        assert raw(base, "GET", "/api/ui-token", {"Origin": "https://evil.example", "Sec-Fetch-Site": "cross-site"})[0] == 403
        assert raw(base, "GET", "/api/ui-token", {"Origin": "https://evil.example", "Sec-Fetch-Site": "same-site"})[0] == 403  # not on the allowlist
        assert raw(base, "GET", "/api/ui-token", {"Origin": UI_ORIGIN, "Sec-Fetch-Site": "cross-site"})[0] == 403
        assert raw(base, "GET", "/api/ui-token", {"Origin": UI_ORIGIN})[0] == 403  # no Sec-Fetch-Site
        assert raw(base, "GET", "/api/ui-token", {**UI_HEADERS, "Host": "evil.example"})[0] == 403  # DNS rebinding
        assert raw(base, "GET", "/api/ui-token", {"Origin": UI_ORIGIN, "Sec-Fetch-Site": "same-origin"})[0] == 200
        page = ui_token(base)
        assert len(page) >= 32
        # the four routes
        body = json.dumps({"email": "a@x.com"}).encode()
        json_type = {"content-type": "application/json"}
        for path, data in (("/api/google/disconnect", body), ("/api/google/tool", b'{"tool":"google_accounts","args":{}}'), ("/api/google/client", b"{}"), ("/api/google/client/remove", b"{}")):
            assert raw(base, "POST", path, json_type, data)[0] == 403, path
            assert raw(base, "POST", path, {**json_type, "x-margin-ui": page[:-1] + "x"}, data)[0] == 403, path
        assert [a["email"] for a in raw(base, "GET", "/api/google/accounts")[1]["accounts"]] == ["a@x.com"]  # nothing happened
        assert raw(base, "POST", "/api/google/disconnect", {**json_type, "x-margin-ui": page}, body) == (200, {"disconnected": True})
        # the pairing route keeps its own token, not this one
        assert raw(base, "POST", "/api/google/exchange", {**json_type, "x-margin-ui": page}, b"{}")[0] == 403
    finally:
        server.shutdown()


def test_the_page_token_is_new_at_every_start_and_unavailable_without_an_allowlist(tmp_path):
    first = make_server(Store(str(tmp_path / "1.db")), 0, {UI_ORIGIN})
    second = make_server(Store(str(tmp_path / "2.db")), 0, {UI_ORIGIN})
    open_ = make_server(Store(str(tmp_path / "3.db")), 0)
    for server in (first, second, open_):
        threading.Thread(target=server.serve_forever, daemon=True).start()
    try:
        assert ui_token(f"http://127.0.0.1:{first.server_port}") != ui_token(f"http://127.0.0.1:{second.server_port}")
        assert raw(f"http://127.0.0.1:{open_.server_port}", "GET", "/api/ui-token", UI_HEADERS)[0] == 403
    finally:
        for server in (first, second, open_):
            server.shutdown()


# ---- one lock per account ---------------------------------------------------------------------------------------
def test_a_slow_refresh_for_one_account_does_not_block_another(fake):
    google = build(fake)
    connect(google, fake, "a@x.com")
    connect(google, fake, "b@y.com")
    fake.refresh_delay["a@x.com"] = 1.5
    done = {}
    slow = threading.Thread(target=lambda: done.setdefault("a", google.access_token("a@x.com")))
    slow.start()
    time.sleep(0.3)  # a@x is now waiting on Google
    began = time.monotonic()
    assert google.access_token("b@y.com").startswith("at-")
    assert time.monotonic() - began < 1.0
    assert "a" not in done
    slow.join(5)
    assert done["a"].startswith("at-")


# ---- the id_token must say the email is verified ----------------------------------------------------------------
@pytest.mark.parametrize("claims", [{"email": "a@x.com"}, {"email": "a@x.com", "email_verified": False}, {"email": "a@x.com", "email_verified": "false"}, {"email": "a@x.com", "email_verified": 1}])
def test_an_id_token_that_does_not_say_the_email_is_verified_is_refused(fake, claims):
    with pytest.raises(GoogleError, match="verified"):
        GoogleAccounts._email_of(fake.id_token(**claims))


@pytest.mark.parametrize("verified", [True, "true"])
def test_a_verified_email_is_accepted(fake, verified):
    assert GoogleAccounts._email_of(fake.id_token(email="A@X.com", email_verified=verified)) == "a@x.com"
