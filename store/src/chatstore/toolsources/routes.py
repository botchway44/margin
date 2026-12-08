"""The HTTP side of the catalog: plain functions that return (status, body), so server.py only forwards to them.

    GET  /api/tool-sources              the sources, no tool lists, no connecting
    GET  /api/tool-sources/<id>/tools   one source's tools (connects on demand, cached for a minute)
    POST /api/tools/suggest {text, limit}   the tools whose words best match `text`
"""

from __future__ import annotations

from .catalog import ToolCatalog

Reply = tuple[int, dict]
OFF: Reply = (404, {"error": "tools are not enabled"})


def get(catalog: ToolCatalog | None, parts: list[str]) -> Reply:
    if catalog is None:
        return OFF
    if parts == ["api", "tool-sources"]:
        return 200, {"sources": catalog.describe_sources()}
    if len(parts) == 4 and parts[:2] == ["api", "tool-sources"] and parts[3] == "tools":
        payload = catalog.tools_payload(parts[2])
        return (200, payload) if payload is not None else (404, {"error": "there is no such tool source"})
    return 404, {"error": "not found"}


def suggest(catalog: ToolCatalog | None, body: object) -> Reply:
    if catalog is None:
        return OFF
    if not isinstance(body, dict) or not isinstance(body.get("text"), str) or not body["text"].strip():
        return 400, {"error": "text is needed: describe what the task has to do"}
    return 200, catalog.suggest(body["text"], body.get("limit", 8))
