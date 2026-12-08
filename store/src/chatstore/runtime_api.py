"""The HTTP side of the runtime: GET /api/runtime and POST /api/runtime/<action>. Kept apart from server.py, which is large."""

from __future__ import annotations

from .runtime import ConsentRequired, Runtime, RuntimeNotReady

ACTIONS = ("install", "start", "stop", "check", "remove")
NEEDS_TOKEN = ("install", "remove", "start", "stop")  # the ones that change the machine: only the app's own page may ask


def runtime_get(runtime: Runtime) -> tuple[int, dict]:
    return 200, runtime.status()


def runtime_post(runtime: Runtime, action: str, body: dict) -> tuple[int, dict]:
    """(status, body). The text of an error is plain words for the person to read."""
    if action not in ACTIONS:
        return 404, {"error": "not found"}
    try:
        if action == "install":
            runtime.install(confirm=body.get("confirm") is True)
        elif action == "remove":
            runtime.remove(confirm=body.get("confirm") is True)
        elif action == "start":
            runtime.start()
        elif action == "stop":
            runtime.stop()
        else:
            runtime.check()
    except ConsentRequired as error:
        return 400, {"error": str(error)}
    except RuntimeNotReady as error:
        return 503, {"error": str(error)}
    return 200, {"ok": True, **runtime.status()}
