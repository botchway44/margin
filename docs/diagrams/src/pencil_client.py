"""Tiny client for the OpenPencil desktop app's local MCP server (streamable HTTP, JSON-RPC).

Open OpenPencil, turn its MCP server on (default http://127.0.0.1:7600/mcp), then:

    python3 -I -c "import sys; sys.path.insert(0, 'docs/diagrams/src'); import pencil_client as p; print(p.call('list_documents'))"

Standard library only. `call(tool, **arguments)` returns the tool's text result (parsed JSON when it is JSON).
"""

from __future__ import annotations

import atexit
import json
import time
import urllib.error
import urllib.request

URL = "http://127.0.0.1:7600/mcp"
_session: str | None = None
""" The server allows only a few sessions at once ("Too many active MCP sessions"), so this client closes its own at exit."""


class PencilError(RuntimeError):
    pass


def _post(body: dict[str, object], sid: str | None = None) -> tuple[str | None, object]:
    req = urllib.request.Request(URL, data=json.dumps(body).encode(), method="POST")
    req.add_header("Content-Type", "application/json")
    req.add_header("Accept", "application/json, text/event-stream")
    if sid:
        req.add_header("mcp-session-id", sid)
    for attempt in range(6):
        try:
            with urllib.request.urlopen(req, timeout=120) as r:  # noqa: S310 (fixed local URL)
                raw = r.read().decode()
                new_sid = r.headers.get("mcp-session-id")
            break
        except urllib.error.HTTPError as e:
            if e.code == 503 and attempt < 5:  # too many sessions: wait for one to expire
                time.sleep(5)
                continue
            raise PencilError(f"OpenPencil answered {e.code}: {e.read().decode()[:200]}") from e
        except urllib.error.URLError as e:
            raise PencilError(f"cannot reach OpenPencil at {URL} (is the app open with its MCP server on?): {e}") from e
    if "id" not in body:
        return new_sid, None
    start = raw.find("{")
    if start < 0:
        raise PencilError(f"unexpected reply: {raw[:200]}")
    return new_sid, json.loads(raw[start:])


def _ensure_session() -> str:
    global _session
    if _session is None:
        sid, _ = _post({"jsonrpc": "2.0", "id": 1, "method": "initialize", "params": {"protocolVersion": "2025-03-26", "capabilities": {}, "clientInfo": {"name": "margin-docs", "version": "1"}}})
        if not sid:
            raise PencilError("the server gave no mcp-session-id")
        _post({"jsonrpc": "2.0", "method": "notifications/initialized"}, sid)
        _session = sid
        atexit.register(close)
    return _session


def close() -> None:
    """End this client's session (called automatically at exit)."""
    global _session
    if _session is None:
        return
    req = urllib.request.Request(URL, method="DELETE")
    req.add_header("mcp-session-id", _session)
    try:
        urllib.request.urlopen(req, timeout=10).close()  # noqa: S310
    except (urllib.error.URLError, OSError):
        pass
    _session = None


def tools() -> list[dict[str, object]]:
    _, reply = _post({"jsonrpc": "2.0", "id": 2, "method": "tools/list"}, _ensure_session())
    assert isinstance(reply, dict)
    return reply["result"]["tools"]


def call(tool: str, /, **arguments: object) -> object:
    _, reply = _post({"jsonrpc": "2.0", "id": 3, "method": "tools/call", "params": {"name": tool, "arguments": arguments}}, _ensure_session())
    assert isinstance(reply, dict)
    if "error" in reply:
        raise PencilError(f"{tool}: {reply['error']}")
    result = reply["result"]
    text = "\n".join(c.get("text", "") for c in result.get("content", []) if c.get("type") == "text")
    if result.get("isError"):
        raise PencilError(f"{tool}: {text}")
    try:
        return json.loads(text)
    except ValueError:
        return text
