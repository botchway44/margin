"""GET /api/downloads/status, POST /api/downloads/start {id} | pause | resume | cancel {deleteFile} (downloads_api.py).

Each function returns (status, body). The POSTs need the page token (server.py checks it). A refusal is 400 or 409 with plain words.
"""

from __future__ import annotations

import json

from .downloads_api import DownloadBusy, DownloadManager

ACTIONS = ("start", "pause", "resume", "cancel")
MAX_BODY = 2_000


def get(manager: DownloadManager | None, parts: list[str]) -> tuple[int, dict]:
    """The status of the one download."""
    if manager is None or parts != ["api", "downloads", "status"]:
        return 404, {"error": "no such page"}
    return 200, manager.status()


def post(manager: DownloadManager | None, action: str, raw: bytes) -> tuple[int, dict]:
    """Start, pause, resume or cancel. The body is checked here, at the edge."""
    if manager is None or action not in ACTIONS:
        return 404, {"error": "no such page"}
    try:
        body = json.loads(raw or b"{}")
    except json.JSONDecodeError:
        return 400, {"error": "Send the request as JSON."}
    if not isinstance(body, dict):
        return 400, {"error": "Send the request as a JSON object."}
    try:
        if action == "start":
            model_id = body.get("id")
            if not isinstance(model_id, str) or not model_id:
                return 400, {"error": "Say which model to download."}
            manager.start(model_id)
        elif action == "pause":
            manager.pause()
        elif action == "resume":
            manager.resume()
        else:
            delete = body.get("deleteFile", False)
            if not isinstance(delete, bool):
                return 400, {"error": "deleteFile must be true or false."}
            manager.cancel(delete)
    except ValueError as error:
        return 400, {"error": str(error)}
    except DownloadBusy as error:
        return 409, {"error": str(error)}
    return 200, manager.status()
