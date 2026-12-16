"""The whiteboard in a chat (docs/plans/chat-whiteboard.md, section 3b): a source of its own in the SAME permission system as every other connector.

The five tools run in the page that holds the board, so this connector only DECLARES them: it gives each a name and a permission level. Nothing here reads or
writes a board, and a scheduled job is never offered any of them (`chat_only`).

Levels (Blocked, Needs approval, Always allow), set under Connectors, Whiteboard:
  board_show    Always allow    it only opens the chat's Board tab (a view; nothing of the person's work changes). It is in the read group, so blocking reading blocks it too
  board_hide    Always allow    it only closes the chat's Board tab (the drawing stays saved, nothing is lost); same read group as board_show
  board_read    Always allow    it only reads the person's own board in this chat
  board_edit    Always allow    adding things, and moving or rewording what the model added itself, are the point of the feature. On the open board a call is one undo step; on a
                                a board that is not open it writes the saved file (no undo). A change to the person's OWN shapes (a move, new words, a label taken off) is asked
                                about like a removal: board_remove's level decides (the page checks it, services/board-gate.ts).
  board_remove  Needs approval  it takes the person's own work off the board; the card names what goes, and only what it named

`board_edit` is in "Can change things" with `board_remove` (Blocking that group blocks both), but it is declared `permission_allow`, so it starts at Always allow.
A setting the person saves for it, or for its group, beats that start. Blocked always wins, including over the "allow everything" switch.
"""

from __future__ import annotations

from .base import Connector, tool_definition

READ = tool_definition("board_read", "Read the whiteboard in this chat as text.", {}, [])
EDIT = tool_definition("board_edit", "Add, move, relabel or put a note beside things on the whiteboard in this chat.", {"operations": {"type": "array"}}, ["operations"])
REMOVE = tool_definition("board_remove", "Take things off the whiteboard in this chat, or clear it.", {"ids": {"type": "array"}, "clear": {"type": "boolean"}}, [])
SHOW = tool_definition("board_show", "Open the whiteboard of this chat in the side panel so the person can see it.", {}, [])
HIDE = tool_definition("board_hide", "Close the whiteboard tab of this chat in the side panel; the drawing stays saved.", {}, [])
NAMES = ("board_read", "board_show", "board_hide", "board_edit", "board_remove")


class Board(Connector):
    id = "board"
    label = "Whiteboard"
    description = "Lets the assistant read what you draw on a chat's whiteboard, add to it and leave notes. It adds things and notes freely and moves or rewords only what it added itself; taking things off it, or changing your own shapes, asks you first."
    read_only = False  # board_edit and board_remove change the board
    tag = "board"
    permission_reads = ("board_read", "board_show", "board_hide")
    permission_allow = ("board_edit",)  # changes the board, so it is in "Can change things", but starts at Always allow (see the module note)
    permission_everything = True  # the one switch: every group that is not Blocked runs without asking
    change_tools = ("board_edit", "board_remove")
    chat_only = NAMES  # a scheduled job gets no board tools in this version
    keywords = ()

    def tools(self) -> list[dict]:
        return [READ, SHOW, HIDE, EDIT, REMOVE]  # listed so each level can be saved and shown; a job is never offered them (chat_only)
