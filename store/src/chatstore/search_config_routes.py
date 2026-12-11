"""GET/POST /api/search/config: which search engine the model's web search uses (webtools.py). Never returns the Brave key, only whether one is saved. `brave_key` is the Keychain lookup the web search shares."""

from __future__ import annotations

import json
import re
from collections.abc import Callable
from urllib.parse import urlparse

from . import webtools
from .keychain import Keychain, KeychainError
from .prefs import Prefs, PrefsError


def brave_key(keychain: Keychain | None) -> str | None:
    if keychain is None:
        return None
    try:
        return keychain.get(*webtools.BRAVE_KEYCHAIN)
    except KeychainError:
        return None  # a Keychain that will not answer means "no key", not a failed search


def config(prefs: Prefs | None, keychain: Keychain | None) -> dict[str, object]:
    """Which engine search will use right now. Never the Brave key: only whether one is saved."""
    own = prefs.all().get(webtools.SEARCH_URL_PREF, "") if prefs else ""
    local = webtools.local_up()
    brave = bool(brave_key(keychain))
    picked = "local" if local else "own" if own else "brave" if brave else "duckduckgo"
    return {"engine": picked, "local": {"running": local}, "own": own, "brave": {"configured": brave}}


def update(prefs: Prefs | None, keychain: Keychain | None, read_body: Callable[[], bytes]) -> tuple[int, dict]:
    """POST /api/search/config {ownUrl?, braveKey?, clearBrave?}. The page token and the content type are checked by the caller."""
    try:
        body = json.loads(read_body() or b"{}")  # read inside the try: a Content-Length that is not a number is a 400, as it was in server.py
        if not isinstance(body, dict):
            raise ValueError("send an object")
        own = body.get("ownUrl")
        if own is not None:
            if not isinstance(own, str):
                raise ValueError("ownUrl must be text")
            own = own.strip()
            if own:
                parts = urlparse(own)
                if parts.scheme not in ("http", "https") or not parts.hostname or parts.username is not None or parts.password is not None:
                    raise ValueError("ownUrl must be an http:// or https:// address with no user name or password")
                try:
                    parts.port  # noqa: B018  a bad port raises here
                except ValueError as error:
                    raise ValueError("ownUrl has a bad port") from error
            if prefs is None:
                return 404, {"error": "settings are not kept here"}
            prefs.set(webtools.SEARCH_URL_PREF, own)  # a private address is fine: it is the person's own server
        key = body.get("braveKey")
        if key is not None or body.get("clearBrave") is True:
            if keychain is None:
                return 404, {"error": "no Keychain here to keep the key"}
            if body.get("clearBrave") is True:
                keychain.delete(*webtools.BRAVE_KEYCHAIN)
            if key is not None:
                if not isinstance(key, str) or not re.fullmatch(r"[\x21-\x7e]{8,200}", key.strip()):
                    raise ValueError("that does not look like a Brave API key")
                keychain.set(*webtools.BRAVE_KEYCHAIN, key.strip())
        return 200, config(prefs, keychain)
    except (PrefsError, ValueError, TypeError, json.JSONDecodeError) as error:
        return 400, {"error": f"bad request: {error}"}
    except KeychainError as error:
        return 500, {"error": str(error)}
