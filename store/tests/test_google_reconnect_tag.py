"""The reconnect tag at the end of a Google error: the one machine-readable line the chat page turns into a Reconnect button, and the
hand-over note a job leaves. The page parser is reconnectFromResult in ui/apps/chat/src/lib/utils/google-tool.ts (same tag shape)."""

import re

import pytest

from chatstore.agent_run import AgentRunner
from chatstore.google import GoogleError
from chatstore.google_errors import explain

from fake_google import FakeGoogle
from test_google import build, connect, fake, script  # noqa: F401  (fake is a fixture)
from test_schedule import FakeModel, call

TAG = re.compile(r"\[reconnect: ([^\s\]]+)(?: ([a-z]+))?\]$")


def test_not_allowed_error_ends_with_the_tag_naming_the_email_and_the_service(fake):
    google = build(fake)
    connect(google, fake, "a@x.com", scopes=["gmail"])
    with pytest.raises(GoogleError) as error:
        google.drive_search("a@x.com", "x")
    assert TAG.search(str(error.value)).groups() == ("a@x.com", "drive")
    assert error.value.reconnect == "a@x.com" and error.value.service == "drive"
    assert str(error.value).count("[reconnect:") == 1


def test_a_scope_insufficient_403_carries_the_same_tag(fake):
    body = {"error": {"code": 403, "message": "Request had insufficient authentication scopes.", "details": [{"reason": "ACCESS_TOKEN_SCOPE_INSUFFICIENT"}]}}
    error = explain("a@x.com", 403, body, "http://h/drive/v3/files")
    assert TAG.search(str(error)).groups() == ("a@x.com", "drive") and error.service == "drive"
    sheets = explain("a@x.com", 403, body, "http://h/v4/spreadsheets/x")
    assert TAG.search(str(sheets)).groups() == ("a@x.com", "drive")  # Sheets is part of the Drive service


def test_an_expired_sign_in_has_the_tag_without_a_service(fake):
    google = build(fake)
    refresh = connect(google, fake, "a@x.com")
    del fake.refresh_tokens[refresh]
    with pytest.raises(GoogleError) as error:
        google.gmail_search("a@x.com", "x")
    assert TAG.search(str(error.value)).groups() == ("a@x.com", None) and error.value.service is None
    with pytest.raises(GoogleError) as again:  # pick() path (the account is already marked)
        google.run_tool("gmail_search", {"account": "a@x.com", "query": "x"})
    assert TAG.search(str(again.value)).groups() == ("a@x.com", None)


def test_errors_that_reconnecting_cannot_fix_carry_no_tag(fake):
    off = {"error": {"code": 403, "message": "Google Sheets API has not been used in project 1 before or it is disabled.", "details": [{"reason": "SERVICE_DISABLED"}]}}
    assert "[reconnect" not in str(explain("a@x.com", 403, off, "http://h/v4/spreadsheets/x"))
    assert "[reconnect" not in str(explain("a@x.com", 404, {}, "http://h/v4/spreadsheets/x"))


def test_a_job_hand_over_says_which_service_to_add(fake):
    google = build(fake)
    connect(google, fake, "a@x.com", scopes=["gmail"])
    model = FakeModel(script(call("drive_search", {"account": "a@x.com", "query": "x"}, "1")))
    result = AgentRunner(model.url, None, None, google=google)({"id": "j-00000005", "name": "n", "prompt": "p", "googleAccounts": ["a@x.com"]}, lambda: False)
    hand = result.handovers[0]
    assert hand["title"] == "Reconnect a@x.com with Drive" and hand["note"].startswith("Reconnect a@x.com with Drive:")
    assert "[reconnect" not in hand["note"]
