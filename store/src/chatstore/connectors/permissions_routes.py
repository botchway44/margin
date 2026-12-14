"""The HTTP side of connector permissions: plain functions that return (status, body), so server.py only forwards to them.

    GET /api/connectors/permissions                 every stored setting, no connecting (what a chat checks before it offers or runs a tool)
    GET /api/connectors/<id>/permissions            one connector's tools with the setting in force and the two groups (connects, cached 1 min)
    GET /api/connectors/<id>/tools/<name>           one tool's full text and inputs, read-only
    PUT /api/connectors/<id>/permissions {groups?: {reads|changes: setting}, tools?: {name: setting}}

`<id>` is the id the Connectors page uses: a tool source (`mcp-<server>`), `mcp:<server>`, or `<source>:<account>` (every account of
a source shares that source's settings, because a tool name is the same for each of them).
"""

from __future__ import annotations

from urllib.parse import unquote

from ..toolsources.catalog import ToolCatalog
from ..toolsources.base import Catalog, ToolInfo, ToolSource
from .permissions import BLOCKED, CHANGES, GROUPS, READS, ConnectorPermissions, PermissionsError, effective, group_of, group_setting

Reply = tuple[int, dict]
OFF: Reply = (404, {"error": "connector permissions are not enabled"})
NO_SUCH: Reply = (404, {"error": "There is no such connector, or it is turned off."})
GROUP_TEXT = {READS: "Read-only tools", CHANGES: "Can change things"}
CLIP = 300


def resolve_source(catalog: ToolCatalog, connector_id: str) -> ToolSource | None:
    """The tool source a Connectors-page id means: the id itself, `<source>:<account>`, or `<kind>:<server>` written `<kind>-<server>`."""
    direct = catalog.source(connector_id)
    if direct is not None:
        return direct
    head, _, rest = connector_id.partition(":")
    if not rest:
        return None
    return catalog.source(head) or catalog.source(f"{head}-{rest}")


def _row(tool: ToolInfo, setting: str, changed: bool, label: str | None = None, no_allow: bool = False) -> dict:
    """`noAllow`: the tool may be Blocked or Needs approval only (a change approved in the desktop approval window each time): the page hides Always allow for it."""
    return {"name": tool.name, "title": tool.title, "description": tool.description[:CLIP], "readOnly": tool.read_only, "group": group_of(label or tool.read_only), "setting": setting, "changed": changed, "noAllow": no_allow}


def overview(perms: ConnectorPermissions | None) -> Reply:
    if perms is None:
        return OFF
    entries, damaged = perms.all()
    return 200, {"damaged": damaged, "connectors": {k: e.to_json() for k, e in entries.items()}}


def _listing(catalog: ToolCatalog, source: ToolSource) -> Catalog:
    return catalog.listing(source.id)


def detail(perms: ConnectorPermissions | None, catalog: ToolCatalog | None, connector_id: str) -> Reply:
    if perms is None or catalog is None:
        return OFF
    source = resolve_source(catalog, connector_id)
    if source is None:
        return NO_SUCH
    entry = perms.get(source.id)
    damaged = perms.damaged
    listing = _listing(catalog, source)
    labels = [(t.name, perms.label(source.id, t.name, t.read_only)) for t in listing.tools]
    rows = [_row(t, BLOCKED if damaged else effective(entry, t.name, perms.label(source.id, t.name, t.read_only)), t.name in entry.tools or t.name in entry.levels, perms.label(source.id, t.name, t.read_only), t.name in entry.no_allow) for t in listing.tools]
    groups = {g: {"title": GROUP_TEXT[g], "count": sum(1 for r in rows if r["group"] == g), "setting": ("blocked" if damaged else group_setting(entry, labels, g))} for g in GROUPS}
    return 200, {"id": connector_id, "sourceId": source.id, "label": source.label, "ok": listing.ok, "reason": listing.reason, "damaged": damaged,
                 "damagedText": perms.damaged_note() if damaged else "", "claimed": source.results_untrusted, "defaults": entry.defaults, "everything": entry.everything, "canEverything": entry.can_everything, "groups": groups, "tools": rows}


def tool_detail(perms: ConnectorPermissions | None, catalog: ToolCatalog | None, connector_id: str, name: str) -> Reply:
    if perms is None or catalog is None:
        return OFF
    source = resolve_source(catalog, connector_id)
    if source is None:
        return NO_SUCH
    found = next((t for t in _listing(catalog, source).tools if t.name == name), None)
    if found is None:
        return 404, {"error": "This connector has no such tool."}
    setting = BLOCKED if perms.damaged else perms.setting(source.id, name, found.read_only)
    return 200, {"id": connector_id, "sourceId": source.id, "label": source.label, "claimed": source.results_untrusted,
                 "tool": {**_row(found, setting, name in perms.get(source.id).tools, perms.label(source.id, name, found.read_only), name in perms.get(source.id).no_allow), "description": found.description, "schema": found.schema}}


def put(perms: ConnectorPermissions | None, catalog: ToolCatalog | None, connector_id: str, body: object) -> Reply:
    if perms is None or catalog is None:
        return OFF
    if not isinstance(body, dict) or set(body) - {"groups", "tools", "reset", "everything"}:
        return 400, {"error": "Send groups and/or tools, each with a setting."}
    source = resolve_source(catalog, connector_id)
    if source is None:
        return NO_SUCH
    if body.get("reset") is True:  # start again after a damaged file: only when the person asked, and only with nothing else in the request
        if set(body) != {"reset"}:
            return 400, {"error": "Reset is only for a damaged permissions file, and is sent alone."}
        try:
            perms.reset()
        except PermissionsError as error:
            return 400, {"error": str(error)}
        return detail(perms, catalog, connector_id)
    listing = _listing(catalog, source)
    known = {t.name: perms.label(source.id, t.name, t.read_only) for t in listing.tools}
    asked = body.get("tools")
    everything = body.get("everything")
    if not listing.ok and isinstance(asked, dict) and any(n not in perms.get(source.id).tools for n in asked):
        return 409, {"error": "This connector's tools could not be listed just now, so they cannot be changed. Try again in a moment."}
    try:
        perms.update(source.id, known, body.get("groups"), body.get("tools"), everything)
    except PermissionsError as error:
        return 400, {"error": str(error)}
    return detail(perms, catalog, connector_id)


# ---- what server.py forwards -------------------------------------------------------------------------

def route_get(perms: ConnectorPermissions | None, catalog: ToolCatalog | None, parts: list[str]) -> Reply | None:
    """The reply for a GET under /api/connectors/ that is about permissions, or None when the path is not one."""
    if parts == ["api", "connectors", "permissions"]:
        return overview(perms)
    if len(parts) == 4 and parts[:2] == ["api", "connectors"] and parts[3] == "permissions":
        return detail(perms, catalog, unquote(parts[2]))
    if len(parts) == 5 and parts[:2] == ["api", "connectors"] and parts[3] == "tools":
        return tool_detail(perms, catalog, unquote(parts[2]), unquote(parts[4]))
    return None


def is_put(parts: list[str]) -> bool:
    return len(parts) == 4 and parts[:2] == ["api", "connectors"] and parts[3] == "permissions"


def route_put(perms: ConnectorPermissions | None, catalog: ToolCatalog | None, parts: list[str], body: object) -> Reply:
    return put(perms, catalog, unquote(parts[2]), body)
