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
        perms.declare(connector.id, connector.permission_reads, connector.strict_default, connector.permission_own, connector.permission_no_allow, connector.permission_everything)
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
    assert board.tool_names() == set(TOOLS)
    assert set(board.chat_only) == set(TOOLS)  # a scheduled job gets no board tools
    assert board.permission_everything is True
    assert board.private_data is True  # what is drawn is the person's own, so it stays out of the notebook and traces


def test_each_tool_has_a_level_of_its_own_that_is_saved(tmp_path):
    perms, _, labels = make(tmp_path)
    perms.update(SRC, labels, tools={"board_remove": ALLOW, "board_edit": ASK})
    assert levels(perms, labels) == {"board_read": ALLOW, "board_edit": ASK, "board_remove": ALLOW}
    again = ConnectorPermissions(tmp_path / "connector-permissions.json")  # a new start reads the same file
    for connector in default_registry().all():
        again.declare(connector.id, connector.permission_reads, connector.strict_default, connector.permission_own, connector.permission_no_allow, connector.permission_everything)
    assert levels(again, labels) == {"board_read": ALLOW, "board_edit": ASK, "board_remove": ALLOW}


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


def test_blocking_the_read_group_blocks_read_and_edit_but_not_remove(tmp_path):
    perms, _, labels = make(tmp_path)
    perms.update(SRC, labels, groups={"reads": BLOCKED})
    assert levels(perms, labels) == {"board_read": BLOCKED, "board_edit": BLOCKED, "board_remove": ASK}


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
