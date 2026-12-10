"""The HTTP side of pins (pins.py): GET /api/pins?conv=, POST /api/pins/{add,remove,undo} {conv, pin | id}, POST /api/pins/keep {conv, id, to: project|me} (the ladder, pins_keep.py), PATCH /api/pins {conv, id, text} (edit the words), POST /api/pins/observe {conv, messages} (the
automatic pins of one reply, autopins.py) and POST /api/pins/auto {conv, on} (the per-chat "pin as we go" switch).

Each function returns (status, body). A pin added over HTTP is always a hand pin: its kind and origin are fixed here, never taken from the request. A word the person can read is the only error text: a request that is not a pin is 400, a pin that is not
there 404, a full list or a file that cannot be used safely 409, a disk that refused 500. The writes need the page token (server.py checks it).
"""

from __future__ import annotations

import json
from urllib.parse import parse_qs

from .autopins import AutoPins
from . import pins_keep
from .chatdirs import BadChatId
from .limits import PIN_BODY_MAX_BYTES, PIN_OBSERVE_BODY_MAX_BYTES
from .pins import BadPin, NoSuchPin, PinsFull, PinsUnreadable, PinStore

ACTIONS = ("add", "remove", "undo", "copy", "observe", "auto", "keep")
MAX_BODY = PIN_BODY_MAX_BYTES


def max_body(action: str) -> int:
    return PIN_OBSERVE_BODY_MAX_BYTES if action == "observe" else MAX_BODY


def _run(call) -> tuple[int, dict]:
    try:
        return 200, call()
    except BadChatId:
        return 400, {"error": "That is not a chat."}
    except BadPin as error:
        return 400, {"error": str(error)}
    except NoSuchPin as error:
        return 404, {"error": str(error)}
    except (PinsFull, PinsUnreadable) as error:
        return 409, {"error": str(error)}
    except OSError:
        return 500, {"error": "The pins could not be saved."}


def get(store: PinStore | None, query_string: str, auto: AutoPins | None = None) -> tuple[int, dict]:
    if store is None:
        return 404, {"error": "Pins are not enabled."}
    conv = parse_qs(query_string).get("conv", [None])[0]
    return _run(lambda: {**store.read(conv), **({"auto": {"on": auto.is_on(conv)}} if auto is not None else {}), "ladder": pins_keep.state(store.dirs, conv)})


def post(store: PinStore | None, action: str, raw: bytes, auto: AutoPins | None = None) -> tuple[int, dict]:
    if store is None:
        return 404, {"error": "Pins are not enabled."}
    try:
        body = json.loads(raw or b"{}")
    except (ValueError, UnicodeDecodeError):
        return 400, {"error": "The request was not readable."}
    if not isinstance(body, dict):
        return 400, {"error": "The request was not readable."}
    if action in ("observe", "auto"):
        if auto is None:
            return 404, {"error": "Pins are not enabled."}
        if action == "observe":
            return _run(lambda: auto.observe(body.get("conv"), body.get("messages")))
        on = body.get("on")
        if not isinstance(on, bool):
            return 400, {"error": "Say whether pinning as we go is on or off."}
        return _run(lambda: {"on": auto.set_on(body.get("conv"), on)})
    if action == "add":
        pin = body.get("pin")
        if isinstance(pin, dict) and (pin.get("kind", "hand") != "hand" or pin.get("origin", "hand") != "hand"):
            return 400, {"error": "Only a pin you make by hand can be added from here."}  # automatic pins are made by code inside the store, never claimed by a request
        return _run(lambda: store.add(body.get("conv"), {**pin, "kind": "hand", "origin": "hand"} if isinstance(pin, dict) else pin))
    if action == "copy":
        return _run(lambda: store.copy(body.get("from"), body.get("to")))  # a fork gets the active pins of its source, as hand pins
    if action == "keep":
        return _run(lambda: pins_keep.keep(store.dirs, store, body.get("conv"), body.get("id"), body.get("to")))  # a press only: copies the words up, never moves the pin
    if action == "remove":
        return _run(lambda: store.remove(body.get("conv"), body.get("id")))
    return _run(lambda: store.undo(body.get("conv"), body.get("id")))


def patch(store: PinStore | None, raw: bytes) -> tuple[int, dict]:
    """PATCH /api/pins {conv, id, text}: change the words of one pin (the pin's own page). Needs the page token (server.py checks it)."""
    if store is None:
        return 404, {"error": "Pins are not enabled."}
    try:
        body = json.loads(raw or b"{}")
    except (ValueError, UnicodeDecodeError):
        return 400, {"error": "The request was not readable."}
    if not isinstance(body, dict):
        return 400, {"error": "The request was not readable."}
    return _run(lambda: store.edit(body.get("conv"), body.get("id"), body.get("text")))
