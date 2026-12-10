"""The HTTP side of the Projects pages (workspace_ops.py).

    GET  /api/workspaces                         the visible projects, newest activity first (id, name, chats, folders, problem)
    GET  /api/workspaces/one?id=                 one project: its chats, and its folders with their level and where else each is attached
    GET  /api/workspaces/files?id=&limit=       the project's files: attached to its chats' messages and made in their work folders (workspace_files.py); {files, total, more}
    GET  /api/workspaces/of?conv=                the project a chat is in, or null when it is only the chat's own
    GET  /api/workspaces/with-folder?path=&except=   the projects that already have this folder (the attach screen's "Also attached to ...")
    POST /api/workspaces/create {name, conv?}    a new project; with `conv` that chat moves into it
    POST /api/workspaces/promote {id, name}      make a chat's workspace a project, or rename a project
    POST /api/workspaces/move {conv, to}         move a chat into a project
    POST /api/workspaces/leave {conv}            take a chat out of its project (it becomes a chat of its own)
    POST /api/workspaces/delete {id}             delete a project and keep its chats as separate chats
    POST /api/workspaces/attach {id, path, access}   attach a folder at `ask` or `always`, or change the level of one already attached
    POST /api/workspaces/detach {id, path}       take a folder off (the folder itself is never touched; its grant goes with it)

Each function returns (status, body). The writes need the page token (server.py checks it). A refusal is 400 with words the person can read.
"""

from __future__ import annotations

import json
from urllib.parse import parse_qs

from .chatdirs import BadChatId
from .workspace_files import parse_limit
from .workspace_ops import WorkspaceOps
from .workspaces import WorkspaceError

ACTIONS = ("create", "promote", "move", "leave", "delete", "attach", "detach")
MAX_BODY = 20_000


def _first(query: dict[str, list[str]], name: str) -> str:
    return query.get(name, [""])[0]


def get(ops: WorkspaceOps | None, route: str, query_string: str) -> tuple[int, dict]:
    if ops is None:
        return 404, {"error": "Projects are not enabled."}
    query = parse_qs(query_string)
    try:
        if route == "":
            return 200, {"workspaces": ops.listing()}
        if route == "one":
            return 200, ops.detail(_first(query, "id"))
        if route == "files":
            return 200, ops.files(_first(query, "id"), parse_limit(_first(query, "limit")))
        if route == "of":
            return 200, {"project": ops.of_chat(_first(query, "conv"))}
        if route == "with-folder":
            return 200, {"projects": ops.with_folder(_first(query, "path"), _first(query, "except"))}
    except LookupError as error:
        return 404, {"error": str(error)}
    except BadChatId:
        return 400, {"error": "That is not a chat."}
    except ValueError as error:
        return 400, {"error": str(error)}
    return 404, {"error": "no such page"}


def _text(body: dict, name: str) -> str:
    value = body.get(name)
    if not isinstance(value, str):
        raise WorkspaceError(f"send {name} as text")
    return value


def post(ops: WorkspaceOps | None, action: str, raw: bytes) -> tuple[int, dict]:
    if ops is None:
        return 404, {"error": "Projects are not enabled."}
    try:
        body = json.loads(raw or b"{}")
        if not isinstance(body, dict):
            raise ValueError
    except ValueError:
        return 400, {"error": "send a JSON object"}
    try:
        if action == "create":
            conv = body.get("conv")
            if conv is not None and not isinstance(conv, str):
                return 400, {"error": "conv is a chat id"}
            ws = ops.create(_text(body, "name"), conv or None)
            return 200, {"id": ws}
        if action == "promote":
            return 200, {"id": ops.promote(_text(body, "id"), _text(body, "name"))}
        if action == "move":
            return 200, ops.move(_text(body, "conv"), _text(body, "to"))
        if action == "leave":
            return 200, ops.leave(_text(body, "conv"))
        if action == "delete":
            return 200, ops.delete(_text(body, "id"))
        if action == "attach":
            found = ops.attach(_text(body, "id"), _text(body, "path"), _text(body, "access"))
            return 200, {"path": found.path, "label": found.label, "access": found.access}
        if action == "detach":
            found, reset = ops.detach(_text(body, "id"), _text(body, "path"))
            return 200, {"path": found.path, "label": found.label, "reset": reset}
    except (WorkspaceError, BadChatId) as error:
        return 400, {"error": str(error) if isinstance(error, WorkspaceError) else "That is not a chat."}
    except OSError:
        return 500, {"error": "The folder could not be changed: nothing was lost; try again."}
    return 404, {"error": "no such action"}


__all__ = ["ACTIONS", "MAX_BODY", "get", "post"]
