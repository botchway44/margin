"""The HTTP side of a chat's whiteboard (board.py).

    GET /api/chats/<chat>/board                    -> {exists, text?, setAside?}  the saved scene (Excalidraw's JSON as text)
    PUT /api/chats/<chat>/board[?keep=1]           the scene as the request body (application/json, at most 5 MB)  -> {ok, bytes}; keep=1 keeps the old file as board.excalidraw.bad first
                                                   (404 for a chat that was never made)
    PUT /api/chats/<chat>/board/export/<png|svg|json>   the picture or file as the request body  -> {ok, name, bytes}: a NEW file board-<date>-<time>.<kind> in the chat's work folder

Each function returns (status, body). The writes need the page token (server.py checks it). A word the person can read is the only error text.
"""

from __future__ import annotations

from .board import BOARD_MAX_BYTES, EXPORT_MAX_BYTES, BadBoard, Boards
from .chatdirs import BadChatId


def is_route(parts: list[str]) -> bool:
    return (len(parts) == 4 and parts[:2] == ["api", "chats"] and parts[3] == "board") or (len(parts) == 6 and parts[:2] == ["api", "chats"] and parts[3:5] == ["board", "export"] and parts[5] in EXPORT_MAX_BYTES)


def max_body(parts: list[str]) -> int:
    return EXPORT_MAX_BYTES.get(parts[5], 0) if len(parts) == 6 else BOARD_MAX_BYTES


def _run(call) -> tuple[int, dict]:
    try:
        return 200, call()
    except BadChatId:
        return 400, {"error": "That is not a chat."}
    except BadBoard as error:
        return error.status, {"error": str(error)}
    except OSError:
        return 500, {"error": "The board could not be saved."}


def get(boards: Boards | None, conv: str) -> tuple[int, dict]:
    if boards is None:
        return 404, {"error": "The board is not enabled."}
    return _run(lambda: boards.read(conv))


def put(boards: Boards | None, parts: list[str], raw: bytes, query: str = "") -> tuple[int, dict]:
    if boards is None:
        return 404, {"error": "The board is not enabled."}
    if len(parts) == 6:
        return _run(lambda: boards.save_export(parts[2], parts[5], raw))
    return _run(lambda: boards.write(parts[2], raw, keep_old="keep=1" in query.split("&")))
