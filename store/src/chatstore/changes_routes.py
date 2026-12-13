"""The HTTP side of prepared changes (changes.py): plain functions that return (status, body), so server.py only forwards to them.

    GET  /api/changes/<id>?convId=                the record and its state. The page token (the card) OR the desktop app's pairing token (its dialog).
                                          The record holds cell contents, so it is never an open GET.
    POST /api/changes/approve {id, digest, signature}   ONLY with the desktop app's pairing token AND a signature from its approval key.
                                          A web page, with the page token, is refused: it can neither approve nor forge the signature.
    POST /api/changes/deny {id, convId}   the page token (nothing was written, so nothing needs signing); convId is the chat the card is in
    POST /api/changes/undo {id, convId}   the page token: prepares the change that puts the old values back (it still needs approving)

The model has no tool for any of these, and the shell fence blocks localhost.
"""

from __future__ import annotations

import re
from collections.abc import Callable
from urllib.parse import parse_qs

from .changes import ChangeBook, ChangeError
from .chatdirs import SAFE_ID

Reply = tuple[int, dict]
OFF: Reply = (404, {"error": "changes are not enabled"})
MAX_BODY = 8 * 1024
ID = re.compile(r"^c-[0-9a-f]{12}$")


def _id(raw: object) -> str:
    if not isinstance(raw, str) or not ID.match(raw):
        raise ChangeError("That is not a change id.", 400)
    return raw


def get(book: ChangeBook | None, change_id: str, query: str, page: bool, desktop: bool) -> Reply:
    """The desktop app reads any change (it shows and signs it); a card names its chat with ?convId= and sees only that chat's changes."""
    if book is None:
        return OFF
    if not (page or desktop):
        return 403, {"error": "this needs the app's page token or the desktop app"}
    conversation: str | None = None
    if not desktop:
        conversation = parse_qs(query).get("convId", [""])[0]
        if not SAFE_ID.fullmatch(conversation):
            return 400, {"error": "convId (the chat the card is in) is needed."}
    try:
        return 200, {"change": book.get(_id(change_id), conversation)}
    except ChangeError as error:
        return error.status, {"error": str(error)}


def post(
    book: ChangeBook | None,
    verify: Callable[[str, str, object], bool] | None,
    action: str,
    body: dict,
    page: bool,
    desktop: bool,
) -> Reply:
    if book is None or verify is None:
        return OFF
    try:
        if action == "approve":
            if not desktop:  # the page's token is not enough, however it got it
                return 403, {
                    "error": "A change is approved only in the desktop app's own dialog, never from a web page."
                }
            return 200, {
                "change": book.approve(
                    _id(body.get("id")),
                    body.get("digest"),
                    body.get("signature"),
                    verify,
                )
            }
        if not page:
            return 403, {"error": "this needs the app's page token"}
        if action in ("deny", "undo"):
            conversation = body.get("convId")  # the chat the card is in: another chat's change is "no such change"
            if not isinstance(conversation, str) or not SAFE_ID.fullmatch(conversation):
                raise ChangeError("Say which chat the change belongs to.", 400)
            change_id = _id(body.get("id"))
            return 200, {"change": (book.deny if action == "deny" else book.undo)(change_id, conversation)}
    except ChangeError as error:
        return error.status, {"error": str(error)}
    except (
        ValueError
    ):  # a record that cannot be encoded for its digest: refused in words, never a 500
        return 400, {"error": "This change cannot be checked. Nothing was written."}
    return 404, {"error": f"unknown action: {action}"}
