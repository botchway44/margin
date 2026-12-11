"""C-63: the search-config routes moved from server.py to search_config_routes.py. These pin every refusal and message (the HTTP tests read only the happy paths and the token)."""

from __future__ import annotations

import json
from pathlib import Path

import pytest

from chatstore import search_config_routes as routes
from chatstore import webtools
from chatstore.keychain import KeychainError, MemoryKeychain
from chatstore.prefs import Prefs

KEY = "k" * 20


def post(prefs: Prefs | None, keychain: MemoryKeychain | None, body: object) -> tuple[int, dict]:
    return routes.update(prefs, keychain, json.dumps(body).encode())


@pytest.fixture()
def prefs(tmp_path: Path) -> Prefs:
    return Prefs(tmp_path / "prefs.json")


@pytest.fixture(autouse=True)
def no_local_engine(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(webtools, "local_up", lambda url=webtools.LOCAL_SEARCH_URL: False)


@pytest.mark.parametrize(
    ("body", "message"),
    [
        ([], "bad request: send an object"),
        ({"ownUrl": 5}, "bad request: ownUrl must be text"),
        ({"ownUrl": "ftp://x.example"}, "bad request: ownUrl must be an http:// or https:// address with no user name or password"),
        ({"ownUrl": "http://user:pw@x.example"}, "bad request: ownUrl must be an http:// or https:// address with no user name or password"),
        ({"ownUrl": "http://x.example:99999"}, "bad request: ownUrl has a bad port"),
        ({"braveKey": 12345678}, "bad request: that does not look like a Brave API key"),
        ({"braveKey": "short"}, "bad request: that does not look like a Brave API key"),
        ({"braveKey": "has a space in it 123"}, "bad request: that does not look like a Brave API key"),
    ],
)
def test_a_bad_body_is_a_400_with_its_own_words(prefs: Prefs, body: object, message: str) -> None:
    assert post(prefs, MemoryKeychain(), body) == (400, {"error": message})


def test_text_that_is_not_json_is_a_400(prefs: Prefs) -> None:
    status, answer = routes.update(prefs, MemoryKeychain(), b"{not json")
    assert status == 400 and answer["error"].startswith("bad request: ")


def test_no_prefs_or_no_keychain_is_a_404_with_its_own_words() -> None:
    assert post(None, MemoryKeychain(), {"ownUrl": "http://x.example"}) == (404, {"error": "settings are not kept here"})
    assert post(None, None, {"braveKey": KEY}) == (404, {"error": "no Keychain here to keep the key"})
    assert post(None, None, {"clearBrave": True}) == (404, {"error": "no Keychain here to keep the key"})


def test_the_key_is_saved_trimmed_and_clear_removes_it(prefs: Prefs) -> None:
    keychain = MemoryKeychain()
    assert post(prefs, keychain, {"braveKey": f"  {KEY}  "})[0] == 200
    assert keychain.get(*webtools.BRAVE_KEYCHAIN) == KEY
    status, answer = post(prefs, keychain, {"clearBrave": True})
    assert status == 200 and answer["brave"] == {"configured": False}
    assert keychain.get(*webtools.BRAVE_KEYCHAIN) is None


def test_a_good_own_url_is_trimmed_saved_and_reported(prefs: Prefs) -> None:
    status, answer = post(prefs, MemoryKeychain(), {"ownUrl": "  http://search.example:8080  "})
    assert status == 200 and answer["own"] == "http://search.example:8080" and answer["engine"] == "own"
    assert post(prefs, MemoryKeychain(), {"ownUrl": ""})[1]["own"] == ""


class BrokenKeychain(MemoryKeychain):
    def get(self, service: str, account: str) -> str | None:
        raise KeychainError("locked")

    def set(self, service: str, account: str, value: str) -> None:
        raise KeychainError("locked")


def test_a_keychain_that_will_not_answer_is_no_key_for_a_search_and_a_500_for_a_save(prefs: Prefs) -> None:
    assert routes.brave_key(BrokenKeychain()) is None
    assert routes.brave_key(None) is None
    assert post(prefs, BrokenKeychain(), {"braveKey": KEY}) == (500, {"error": "locked"})
