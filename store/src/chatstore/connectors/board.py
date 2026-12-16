"""The whiteboard in a chat (docs/plans/chat-whiteboard.md, section 3b): a source of its own in the SAME permission system as every other connector.

The three tools run in the page that holds the board, so this connector only DECLARES them: it gives each a name and a permission level. Nothing here reads or
writes a board, and a scheduled job is never offered any of them (`chat_only`).

Levels (Blocked, Needs approval, Always allow), set under Connectors, Whiteboard:
  board_read    Always allow    it only reads the person's own board in this chat
  board_edit    Always allow    adding, moving, relabelling and notes are the point of the feature; each is one undo step and is marked as the model's
  board_remove  Needs approval  it takes the person's own work off the board

`board_edit` is in "Can change things" with `board_remove` (Blocking that group blocks both), but it is declared `permission_allow`, so it starts at Always allow.
A setting the person saves for it, or for its group, beats that start. Blocked always wins, including over the "allow everything" switch.
"""

from __future__ import annotations

from .base import Connector, tool_definition

READ = tool_definition("board_read", "Read the whiteboard in this chat as text.", {}, [])
EDIT = tool_definition("board_edit", "Add, move, relabel or put a note beside things on the whiteboard in this chat.", {"operations": {"type": "array"}}, ["operations"])
REMOVE = tool_definition("board_remove", "Take things off the whiteboard in this chat, or clear it.", {"ids": {"type": "array"}, "clear": {"type": "boolean"}}, [])
NAMES = ("board_read", "board_edit", "board_remove")


class Board(Connector):
    id = "board"
    label = "Whiteboard"
    description = "Lets the assistant read what you draw on a chat's whiteboard, add to it and leave notes. Taking things off it asks you first."
    read_only = False  # board_edit and board_remove change the board
    tag = "board"
    permission_reads = ("board_read",)
    permission_allow = ("board_edit",)  # changes the board, so it is in "Can change things", but starts at Always allow (see the module note)
    permission_everything = True  # the one switch: every group that is not Blocked runs without asking
    change_tools = ("board_edit", "board_remove")
    chat_only = NAMES  # a scheduled job gets no board tools in this version
    keywords = ()

    def tools(self) -> list[dict]:
        return [READ, EDIT, REMOVE]  # listed so each level can be saved and shown; a job is never offered them (chat_only)
