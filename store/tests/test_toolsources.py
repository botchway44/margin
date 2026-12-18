"""The live tool catalog (phase 1): canonical JSON and tool hashes shared with the desktop app, the built-in connectors wrapped as
sources, a made-up source added in a test file only, and the two catalog routes."""

import hashlib
import json
import threading
import urllib.error
import urllib.request

import pytest

from chatstore.connectors import default_registry
from chatstore.db import Store
from chatstore.schedule import JobBook, Scheduler
from chatstore.server import make_server
from chatstore.toolsources import BuiltInSources, Catalog, CanonicalError, ToolCatalog, ToolInfo, ToolSource, canonical_json, tool_hash
from chatstore.updates import Updates
from repo_paths import VECTORS as VECTOR_FILES

VECTORS = json.loads((VECTOR_FILES / "tool-hash-vectors.json").read_text())


# ---- canonical JSON and the tool hash: the same bytes in Python and in the desktop app ---------------

@pytest.mark.parametrize("case", VECTORS["vectors"], ids=lambda c: c["label"])
def test_canonical_json_and_the_hash_match_the_shared_vectors(case):
    assert canonical_json(case["basis"]).decode("utf-8") == case["canonical"]
    assert tool_hash(case["basis"]) == case["hash"] == hashlib.sha256(case["canonical"].encode("utf-8")).hexdigest()


def test_key_order_does_not_change_the_bytes():
    assert canonical_json({"a": 1, "b": {"c": 2, "d": 3}}) == canonical_json({"b": {"d": 3, "c": 2}, "a": 1})
    assert tool_hash({"x": [1, 2]}) != tool_hash({"x": [2, 1]})  # the order of a list is part of it


@pytest.mark.parametrize("text", VECTORS["refused"])
def test_a_decimal_number_or_an_unsafe_integer_is_refused(text):
    with pytest.raises(CanonicalError):
        canonical_json(json.loads(text))


def test_other_things_that_cannot_be_written_the_same_way_everywhere_are_refused():
    for bad in ({"a": float("nan")}, {"a": {1, 2}}, {1: "x"}, {"a": "lone \ud800 half"}, {"a": b"bytes"}):
        with pytest.raises(CanonicalError):
            canonical_json(bad)


# ---- the built-in connectors as sources ---------------------------------------------------------------

def built_in_catalog() -> ToolCatalog:
    return ToolCatalog([BuiltInSources(default_registry())])


def test_every_connector_is_a_source_with_the_same_id_and_nothing_changed_in_the_connectors():
    registry = default_registry()
    catalog = built_in_catalog()
    assert [s.id for s in catalog.sources()] == [c.id for c in registry.all()]
    web = catalog.source("web")
    assert web.kind == "built_in" and web.origin == "Built in" and web.unattended is True
    assert web.identity() == "builtin|web"
    assert catalog.source("signed_in_browser").identity() == "builtin|signedIn"  # the tag, never the id: it is what older approvals signed


def test_built_in_tools_are_listed_with_an_id_a_label_and_a_hash_that_ignores_the_wording():
    catalog = built_in_catalog()
    listing = catalog.listing("web")
    assert listing.ok and {t.name for t in listing.tools} >= {"browser_open", "browser_snapshot", "browser_eval"}
    opened = next(t for t in listing.tools if t.name == "browser_open")
    assert opened.read_only == "no"  # the web can click and fill in forms
    assert opened.basis == {"builtin": "web", "name": "browser_open", "contract": "1"}
    assert opened.hash == tool_hash({"builtin": "web", "name": "browser_open", "contract": "1"})
    assert catalog.listing("google").tools and all(t.read_only == ("no" if t.name == "sheets_update" else "yes") for t in catalog.listing("google").tools)
    assert [t.name for t in catalog.listing("memory").tools] == ["update_notes"]


def test_a_built_in_tool_that_changes_must_bump_its_contract():
    """tests/vectors/builtin-tool-contracts.json holds, for each built-in tool, its contract and a hash of its schema. Change a tool's
    schema and this fails until the connector's `contract` is raised AND the file is updated: a Margin update that gives a
    tool more power must void the approvals of the jobs that hold it."""
    seen = {}
    for source in built_in_catalog().sources():
        for tool in source.catalog(1).tools:
            seen[f"{source.id}/{tool.name}"] = {"contract": tool.basis["contract"], "schemaHash": tool_hash(tool.schema)}
    recorded = json.loads((VECTOR_FILES / "builtin-tool-contracts.json").read_text())
    for tool_id, now in seen.items():
        before = recorded.get(tool_id)
        assert before is not None, f"{tool_id} is new: add it to builtin-tool-contracts.json"
        if before["schemaHash"] != now["schemaHash"]:
            assert before["contract"] != now["contract"], f"{tool_id} changed its inputs: raise the connector's `contract`, then update builtin-tool-contracts.json"
        assert before == now, f"{tool_id}: update builtin-tool-contracts.json"
    assert set(recorded) == set(seen)


# ---- a made-up source, in this test file only ---------------------------------------------------------

class Tickets(ToolSource):
    """A source nobody wrote code for: only this class. It must show up in the catalog and both routes with no other change."""

    id = "tickets"
    label = "Ticket desk"
    origin = "desk.test"
    kind = "other"
    description = "Reads the open tickets."

    def identity(self) -> str:
        return "other|tickets"

    def catalog(self, timeout: float) -> Catalog:
        schema = {"type": "object", "properties": {"queue": {"type": "string"}}, "required": []}
        return Catalog(True, "", [ToolInfo.of("list_tickets", "List tickets", "Lists the open tickets in a queue.", schema, {}, "no"),
                                  ToolInfo.of("close_ticket", "Close a ticket", "Closes one ticket.", {"type": "object", "properties": {"id": {"type": "string"}}, "required": ["id"]}, {}, "no")])


def serve(tmp_path, catalog):
    scheduler = Scheduler(JobBook(tmp_path), lambda job, stop: None, Updates(tmp_path / "updates.json"), catalog=catalog)
    server = make_server(Store(":memory:"), 0, {"http://127.0.0.1:8123"}, scheduler=scheduler)
    threading.Thread(target=server.serve_forever, daemon=True).start()
    base = f"http://127.0.0.1:{server.server_port}"

    def send(path, body=None):
        request = urllib.request.Request(base + path, None if body is None else json.dumps(body).encode(), {"content-type": "application/json"})
        try:
            with urllib.request.urlopen(request) as response:
                return response.status, json.loads(response.read())
        except urllib.error.HTTPError as error:
            return error.code, json.loads(error.read())

    return send, server


def test_a_made_up_source_shows_up_in_the_catalog_and_both_routes(tmp_path):
    catalog = ToolCatalog([BuiltInSources(default_registry()), lambda: [Tickets()]])
    send, server = serve(tmp_path, catalog)
    try:
        status, listing = send("/api/tool-sources")
        assert status == 200
        by_id = {s["id"]: s for s in listing["sources"]}
        assert {"web", "sandbox", "signed_in_browser", "google", "memory", "board", "tickets"} == set(by_id)
        assert by_id["tickets"] == {"id": "tickets", "label": "Ticket desk", "origin": "desk.test", "kind": "other", "description": "Reads the open tickets.",
                                    "hasInstances": False, "instances": [], "unattended": True, "setupNeeded": None, "toolCount": None, "hasSecret": False, "privateData": True}
        assert "tools" not in by_id["tickets"]  # the list stays small
        status, tools = send("/api/tool-sources/tickets/tools")
        assert status == 200 and tools["ok"] is True
        assert [t["id"] for t in tools["tools"]] == ["tickets/list_tickets", "tickets/close_ticket"]
        assert tools["tools"][0] == {"id": "tickets/list_tickets", "name": "list_tickets", "title": "List tickets", "description": "Lists the open tickets in a queue.", "readOnly": "no", "blocked": False, "chatOnly": False}
        assert send("/api/tool-sources/nothing/tools")[0] == 404
        assert send("/api/tool-sources")[1]["sources"][-1]["toolCount"] == 2  # known after the first listing
    finally:
        server.shutdown()


def test_the_routes_say_so_when_tools_are_not_enabled(tmp_path):
    scheduler = Scheduler(JobBook(tmp_path), lambda job, stop: None, Updates(tmp_path / "updates.json"))
    server = make_server(Store(":memory:"), 0, {"http://127.0.0.1:8123"}, scheduler=scheduler)
    threading.Thread(target=server.serve_forever, daemon=True).start()
    try:
        with pytest.raises(urllib.error.HTTPError) as error:
            urllib.request.urlopen(f"http://127.0.0.1:{server.server_port}/api/tool-sources")
        assert error.value.code == 404
    finally:
        server.shutdown()


def test_two_sources_with_the_same_tool_name_stay_distinct_by_id():
    class Other(Tickets):
        id = "tickets2"
        label = "Other desk"

    catalog = ToolCatalog([lambda: [Tickets(), Other()]])
    ids = [f"{s.id}/{t.name}" for s in catalog.sources() for t in catalog.listing(s.id).tools]
    assert ids == ["tickets/list_tickets", "tickets/close_ticket", "tickets2/list_tickets", "tickets2/close_ticket"]


def test_a_source_id_that_is_used_twice_is_refused_not_silently_replaced():
    catalog = ToolCatalog([lambda: [Tickets()], lambda: [Tickets()]])
    with pytest.raises(ValueError, match="tickets"):
        catalog.sources()


def test_the_listing_is_cached_for_a_minute_and_a_fresh_one_is_always_possible():
    calls = []

    class Counting(Tickets):
        def catalog(self, timeout):
            calls.append(1)
            return super().catalog(timeout)

    now = [0.0]
    catalog = ToolCatalog([lambda: [Counting()]], clock=lambda: now[0])
    catalog.listing("tickets")
    catalog.listing("tickets")
    assert len(calls) == 1
    catalog.fresh("tickets")
    assert len(calls) == 2
    now[0] += 61
    catalog.listing("tickets")
    assert len(calls) == 3


def test_suggest_ranks_by_words_in_name_title_description_and_source_and_returns_few():
    class Many(Tickets):
        def catalog(self, timeout):
            schema = {"type": "object", "properties": {}, "required": []}
            return Catalog(True, "", [ToolInfo.of(f"tool_{i}", f"Tool {i}", f"Does thing number {i}.", schema, {}, "no") for i in range(30)] +
                           [ToolInfo.of("export_png", "Export an image", "Exports a frame as a PNG picture.", schema, {}, "no")])

    catalog = ToolCatalog([lambda: [Many()]])
    found = catalog.suggest("export the frame as a picture", 8)
    assert found["matches"][0]["tools"][0]["id"] == "tickets/export_png"
    assert sum(len(m["tools"]) for m in found["matches"]) <= 8
    assert found["matches"][0]["sourceLabel"] == "Ticket desk"
    assert catalog.suggest("zzzz nothing like it", 8)["matches"] == []
