"""The whiteboard's three tools use the SAME permission system as every connector (docs/plans/chat-whiteboard.md, section 3b):
Blocked / Needs approval / Always allow, the one "allow everything" switch, and Blocked always wins. Throwaway folders only."""

import pytest

from chatstore.connectors import default_registry
from chatstore.connectors.permissions import (
    ALLOW,
    ASK,
    BLOCKED,
    ConnectorPermissions,
    PermissionsError,
)

SRC = "board"
TOOLS = ("board_read", "board_edit", "board_remove")


def make(tmp_path):
    perms = ConnectorPermissions(tmp_path / "connector-permissions.json")
    registry = default_registry()
    for connector in registry.all():  # what server.py does once at start
        perms.declare(connector.id, connector.permission_reads, connector.strict_default, connector.permission_own, connector.permission_no_allow, connector.permission_everything, connector.permission_allow)
    board = registry.get(SRC)
    assert board is not None
    labels = {name: board.read_label(name) for name in TOOLS}
    return perms, board, labels


def levels(perms, labels):
    return {name: perms.setting(SRC, name, labels[name]) for name in TOOLS}


def test_the_defaults_are_read_allow_edit_allow_remove_asks(tmp_path):
    perms, _, labels = make(tmp_path)
    assert levels(perms, labels) == {"board_read": ALLOW, "board_edit": ALLOW, "board_remove": ASK}


def test_the_board_is_a_connector_in_the_registry_whose_tools_no_job_gets(tmp_path):
    _, board, _ = make(tmp_path)
    assert board.tool_names() == set(TOOLS) | {"board_show", "board_hide"}
    assert set(board.chat_only) == set(TOOLS) | {"board_show", "board_hide"}  # a scheduled job gets no board tools, not even the one that opens the tab
    assert board.permission_everything is True
    assert board.private_data is True  # what is drawn is the person's own, so it stays out of the notebook and traces


def test_each_tool_has_a_level_of_its_own_that_is_saved(tmp_path):
    perms, _, labels = make(tmp_path)
    perms.update(SRC, labels, tools={"board_remove": ALLOW, "board_edit": ASK})
    assert levels(perms, labels) == {"board_read": ALLOW, "board_edit": ASK, "board_remove": ALLOW}
    again = ConnectorPermissions(tmp_path / "connector-permissions.json")  # a new start reads the same file
    for connector in default_registry().all():
        again.declare(connector.id, connector.permission_reads, connector.strict_default, connector.permission_own, connector.permission_no_allow, connector.permission_everything, connector.permission_allow)
    assert levels(again, labels) == {"board_read": ALLOW, "board_edit": ASK, "board_remove": ALLOW}


def test_a_saved_choice_for_the_whole_changes_group_beats_the_edit_tools_start_at_always_allow(tmp_path):
    perms, _, labels = make(tmp_path)
    perms.update(SRC, labels, groups={"changes": ASK})
    assert levels(perms, labels) == {"board_read": ALLOW, "board_edit": ASK, "board_remove": ASK}
    perms.update(SRC, labels, groups={"changes": ALLOW})
    assert levels(perms, labels)["board_edit"] == ALLOW and levels(perms, labels)["board_remove"] == ALLOW


def test_board_hide_only_closes_the_tab_so_it_starts_at_always_allow_in_the_read_group_and_blocked_wins(tmp_path):
    perms, board, labels = make(tmp_path)
    labels = {**labels, "board_hide": board.read_label("board_hide")}
    assert perms.setting(SRC, "board_hide", labels["board_hide"]) == ALLOW  # the drawing stays saved: nothing is lost
    perms.update(SRC, labels, tools={"board_hide": BLOCKED})
    assert perms.setting(SRC, "board_hide", labels["board_hide"]) == BLOCKED
    assert perms.setting(SRC, "board_show", board.read_label("board_show")) == ALLOW  # one tool of the group blocked: the others stay
    perms.update(SRC, labels, tools={"board_hide": ASK}, everything=True)
    assert perms.setting(SRC, "board_hide", labels["board_hide"]) == ALLOW  # the one switch, as for the others


def test_board_show_opens_a_tab_so_it_starts_at_always_allow_in_the_read_group_and_blocked_wins(tmp_path):
    perms, board, labels = make(tmp_path)
    labels = {**labels, "board_show": board.read_label("board_show")}
    assert perms.setting(SRC, "board_show", labels["board_show"]) == ALLOW
    perms.update(SRC, labels, tools={"board_show": BLOCKED})
    assert perms.setting(SRC, "board_show", labels["board_show"]) == BLOCKED
    assert perms.setting(SRC, "board_read", labels["board_read"]) == ALLOW  # one tool of the group blocked: the others stay
    perms.update(SRC, labels, tools={"board_show": ASK}, everything=True)
    assert perms.setting(SRC, "board_show", labels["board_show"]) == ALLOW  # the one switch, as for the others


def test_blocked_wins_over_everything_and_the_switch_never_loosens_it(tmp_path):
    perms, _, labels = make(tmp_path)
    perms.update(SRC, labels, tools={"board_remove": BLOCKED})
    perms.update(SRC, labels, everything=True)
    assert levels(perms, labels) == {"board_read": ALLOW, "board_edit": ALLOW, "board_remove": BLOCKED}
    perms.update(SRC, labels, tools={"board_edit": BLOCKED})
    assert perms.setting(SRC, "board_edit", labels["board_edit"]) == BLOCKED


def test_the_switch_makes_what_is_not_blocked_run_without_asking(tmp_path):
    perms, _, labels = make(tmp_path)
    perms.update(SRC, labels, tools={"board_edit": ASK})
    assert perms.setting(SRC, "board_edit", labels["board_edit"]) == ASK
    perms.update(SRC, labels, everything=True)
    assert levels(perms, labels) == {"board_read": ALLOW, "board_edit": ALLOW, "board_remove": ALLOW}
    perms.update(SRC, labels, everything=False)
    assert levels(perms, labels) == {"board_read": ALLOW, "board_edit": ASK, "board_remove": ASK}


def test_blocking_the_read_group_blocks_only_reading(tmp_path):
    perms, _, labels = make(tmp_path)
    perms.update(SRC, labels, groups={"reads": BLOCKED})
    assert levels(perms, labels) == {"board_read": BLOCKED, "board_edit": ALLOW, "board_remove": ASK}


def test_blocking_the_changes_group_blocks_edit_and_remove_but_not_reading(tmp_path):
    perms, _, labels = make(tmp_path)
    perms.update(SRC, labels, groups={"changes": BLOCKED})
    assert levels(perms, labels) == {"board_read": ALLOW, "board_edit": BLOCKED, "board_remove": BLOCKED}


def test_a_damaged_file_blocks_every_board_tool(tmp_path):
    perms, _, labels = make(tmp_path)
    (tmp_path / "connector-permissions.json").write_text("{not json")
    assert levels(perms, labels) == {name: BLOCKED for name in TOOLS}
    with pytest.raises(PermissionsError):
        perms.update(SRC, labels, tools={"board_edit": ALLOW})


def test_another_connector_cannot_use_the_board_switch(tmp_path):
    perms, _, labels = make(tmp_path)
    with pytest.raises(PermissionsError):
        perms.update("web", {"browser_open": "no"}, everything=True)  # only a connector that declares the switch has it
    perms.update(SRC, labels, everything=True)
    assert perms.get("web").everything is False


def test_an_unknown_tool_name_is_refused(tmp_path):
    perms, _, labels = make(tmp_path)
    with pytest.raises(PermissionsError):
        perms.update(SRC, labels, tools={"board_delete_everything": ALLOW})


# ---- what the person sees: Connectors page and the jobs Access tab ----

def test_the_connectors_page_shows_a_clear_name_a_plain_description_and_the_three_tools(tmp_path):
    import json
    import threading
    import urllib.request

    from test_connector_permissions import UI_HEADERS, UI_ORIGIN

    from chatstore.db import Store
    from chatstore.server import make_server
    from chatstore.toolsources import BuiltInSources, ToolCatalog

    perms = ConnectorPermissions(tmp_path / "connector-permissions.json")
    registry = default_registry()
    for connector in registry.all():
        perms.declare(connector.id, connector.permission_reads, connector.strict_default, connector.permission_own, connector.permission_no_allow, connector.permission_everything, connector.permission_allow)

    class Sched:
        catalog = ToolCatalog([BuiltInSources(registry)], permissions=perms)

    server = make_server(Store(str(tmp_path / "c.db")), 0, {UI_ORIGIN}, scheduler=Sched(), permissions=perms)
    threading.Thread(target=server.serve_forever, daemon=True).start()
    base = f"http://127.0.0.1:{server.server_port}"
    try:
        def get(path):
            with urllib.request.urlopen(urllib.request.Request(base + path, headers=UI_HEADERS), timeout=10) as r:
                return json.loads(r.read())

        page = get("/api/connectors/board/permissions")
        assert page["label"] == "Whiteboard" and page["canEverything"] is True and page["everything"] is False
        assert sorted((t["name"], t["setting"], t["group"]) for t in page["tools"]) == [("board_edit", "allow", "changes"), ("board_hide", "allow", "reads"), ("board_read", "allow", "reads"), ("board_remove", "ask", "changes"), ("board_show", "allow", "reads")]
        assert all(t["description"] and not t["noAllow"] for t in page["tools"])  # each can be Blocked, Needs approval or Always allow
        assert page["groups"]["reads"]["count"] == 3 and page["groups"]["changes"]["count"] == 2

        listed = next(c for c in registry.describe() if c["id"] == "board")  # what the jobs Access tab reads (GET /api/connectors)
        assert listed["label"] == "Whiteboard" and listed["description"].startswith("Lets the assistant read what you draw") and "asks you first" in listed["description"]
        assert sorted(listed["chatOnly"]) == sorted((*TOOLS, "board_show", "board_hide"))
    finally:
        server.shutdown()
        server.server_close()
