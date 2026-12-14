"""POST /api/models/switch, /switch/commit, /switch/rollback, /switch/ack and POST /api/model/health/check (docs/plans/change-model.md 3.6 and 3.9).

    switch {id}              the page token AND the desktop app's pairing token (x-bridge-token). The page alone is refused: only the desktop app restarts the model,
                             so only it may start a switch (the page asks it over the chat-window-only IPC).
    switch/commit            both tokens: the new model answered
    switch/rollback {reason} both tokens: put the old model back. `reason` is one of the codes in model_switch.REASONS.
    switch/ack               the page token: the person has seen how it ended
    model/health/check       the pairing token: probe the chat model now instead of waiting out the 30 s gap

Each function returns (status, body). A refusal is 400 or 409 with plain words; a missing token is 403.
"""

from __future__ import annotations

from .model_switch import ModelSwitch, SwitchRefused

Reply = tuple[int, dict]
ACTIONS = ("switch", "commit", "rollback", "ack")
MAX_BODY = 2_000
NEEDS_BOTH = "A model change needs the Margin app itself (its page token and its pairing token). A web page cannot start one."


def post(switch: ModelSwitch | None, action: str, body: dict, page: bool, desktop: bool) -> Reply:
    if switch is None or action not in ACTIONS:
        return 404, {"error": "no such page"}
    if not page:
        return 403, {"error": "this needs the app page's token"}
    if action != "ack" and not desktop:
        return 403, {"error": NEEDS_BOTH}
    try:
        if action == "switch":
            return 200, {"switch": switch.prepare(body.get("id"))}
        if action == "commit":
            return 200, {"switch": switch.commit()}
        if action == "rollback":
            return 200, {"switch": switch.rollback(body.get("reason", "other"))}
        return 200, {"switch": switch.ack()}
    except SwitchRefused as refused:
        return refused.status, {"error": refused.words}
