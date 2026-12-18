"""GET /api/downloads/status, POST /api/downloads/{start,start-embedding,pause,resume,cancel,skip,use-file,choose-again} (downloads_api.py, firstrun_state.py).

start {id, summary?, use?}: the chat model, then the summary helper. `use` defaults to true (first run: the model becomes the chat model); false (the Models screen) downloads and lists it without naming it in server.env, so the model that is running keeps running.
start-summary {id}: the one global summary model, fetched alone (Models > Summary model > Get it). start-embedding {id}: the meaning-search model (role `embedding`), fetched alone into models-embedding/ (C-445). pause, resume, cancel {role?, deleteFile?}: `role` is "chat", "summary" or "embedding" (default: the one running).
skip: do without the summary helper for now. use-file {path}: link a .gguf the person already has.
choose-again: forget the finished choice (files stay on disk) so the chooser starts again; for a model that will not start or whose file is gone.
Each function returns (status, body). The POSTs need the page token (server.py checks it) and are refused on the read channel. A refusal is 400 or 409 with plain words.
"""

from __future__ import annotations

import json
from pathlib import Path

from .downloads_api import DownloadBusy, DownloadManager
from .firstrun_state import RefusedFile

ACTIONS = ("start", "start-summary", "start-embedding", "pause", "resume", "cancel", "skip", "use-file", "choose-again")
MAX_BODY = 4_000


def get(manager: DownloadManager | None, parts: list[str]) -> tuple[int, dict]:
    """The status of the queue."""
    if manager is None or parts != ["api", "downloads", "status"]:
        return 404, {"error": "no such page"}
    return 200, manager.status()


def post(manager: DownloadManager | None, action: str, raw: bytes) -> tuple[int, dict]:
    """Start, pause, resume, cancel, skip or use a file. The body is checked here, at the edge."""
    if manager is None or action not in ACTIONS:
        return 404, {"error": "no such page"}
    try:
        body = json.loads(raw or b"{}")
    except json.JSONDecodeError:
        return 400, {"error": "Send the request as JSON."}
    if not isinstance(body, dict):
        return 400, {"error": "Send the request as a JSON object."}
    role = body.get("role")
    if role is not None and not isinstance(role, str):
        return 400, {"error": "role must be chat, summary or embedding."}
    try:
        if action == "start":
            model_id, summary = body.get("id"), body.get("summary")
            if not isinstance(model_id, str) or not model_id:
                return 400, {"error": "Say which model to download."}
            if summary is not None and not isinstance(summary, str):
                return 400, {"error": "summary must be the id of the summary helper."}
            use = body.get("use", True)
            if not isinstance(use, bool):
                return 400, {"error": "use must be true or false."}
            manager.start(model_id, summary or None, use)
        elif action == "start-summary":
            summary_id = body.get("id")
            if not isinstance(summary_id, str) or not summary_id:
                return 400, {"error": "Say which summary model to download."}
            manager.start_summary(summary_id)
        elif action == "start-embedding":
            embedding_id = body.get("id")
            if not isinstance(embedding_id, str) or not embedding_id:
                return 400, {"error": "Say which meaning-search model to download."}
            manager.start_embedding(embedding_id)
        elif action == "pause":
            manager.pause(role)
        elif action == "resume":
            manager.resume(role)
        elif action == "skip":
            manager.skip()
        elif action == "choose-again":
            manager.choose_again()
        elif action == "use-file":
            path = body.get("path")
            if not isinstance(path, str) or not path:
                return 400, {"error": "Say which file to use."}
            manager.use_existing_file(Path(path))
        else:
            delete = body.get("deleteFile", False)
            if not isinstance(delete, bool):
                return 400, {"error": "deleteFile must be true or false."}
            manager.cancel(delete, role)
    except (ValueError, RefusedFile) as error:
        return 400, {"error": str(error)}
    except DownloadBusy as error:
        return 409, {"error": str(error)}
    return 200, manager.status()
