"""The episode routes: what a compaction saved (GET and POST /api/episodes) and the Claude merge of those notes (GET and POST /api/episodes/consolidate).

Each function returns (status, dict). server.py checks the content type of a POST, then hands over `read_body`, so the body is read INSIDE the same try as before:
a Content-Length that is not a number is the same 400 as it was in server.py. Saving an episode writes the files (episodes.py), the summary tree node
(memory_tree.py) and, in a project, a copy of its notes.md (workspace_notes.py).
"""

from __future__ import annotations

import json
import shutil
from collections.abc import Callable
from urllib.parse import parse_qs

from . import sourcelog
from .chatdirs import SAFE_ID, ChatDirs
from .consolidate import Consolidator, notes_for
from .episodes import save_episode
from .memory_scopes import placement
from .memory_tree import record_episode
from .notebook import KEEP_MAIL_PREF
from .prefs import Prefs
from .tree_upgrade import Upgrader
from .workspace_notes import snapshot

Answer = tuple[int, dict]


def notes(chat_dirs: ChatDirs | None, query_string: str) -> Answer:
    """GET ?convId=&expect=: the saved notes a chat may start its next compaction from, or {usable: false}."""
    query = parse_qs(query_string)
    conv_id = query.get("convId", [""])[0]
    try:
        expect = int(query.get("expect", ["0"])[0])
    except ValueError:
        expect = 0
    if chat_dirs is None or not SAFE_ID.fullmatch(conv_id):
        return 200, {"usable": False}
    return 200, notes_for(chat_dirs.episodes(conv_id), expect)


def merge_status(consolidator: Consolidator | None, query_string: str) -> Answer:
    """GET ?convId=: is the claude command there, is a merge running for this chat, and how the last one failed."""
    conv_id = parse_qs(query_string).get("convId", [""])[0]
    if consolidator is None or not SAFE_ID.fullmatch(conv_id):
        return 200, {"available": False, "running": False, "error": None}
    return 200, {
        "available": shutil.which("claude") is not None,
        "running": consolidator.running(conv_id),
        "error": consolidator.last_error.get(conv_id),
    }


def consolidate(consolidator: Consolidator | None, chat_dirs: ChatDirs | None, read_body: Callable[[], bytes]) -> Answer:
    """POST {convId, allowExternal}: start the Claude merge. The summary text leaves this machine, so only when the request says the person agreed."""
    if consolidator is None or chat_dirs is None:
        return 404, {"error": "consolidation is not enabled"}
    try:
        body = json.loads(read_body() or b"{}")
        conv_id = str(body["convId"])
        if not SAFE_ID.fullmatch(conv_id):
            raise ValueError("bad conversation id")
    except (ValueError, KeyError, json.JSONDecodeError) as error:
        return 400, {"error": f"bad request: {error}"}
    if body.get("allowExternal") is not True:
        return 403, {"error": "this sends your chat text to Claude: the request must say allowExternal"}
    if shutil.which("claude") is None and consolidator.command is None:
        return 404, {"error": "the claude command is not installed"}
    return 202, {"started": consolidator.start(conv_id)}


def save(chat_dirs: ChatDirs | None, prefs: Prefs | None, upgrader: Upgrader | None, read_body: Callable[[], bytes]) -> Answer:
    """POST {convId, index, messages, summary?, title?}: save the text a compaction summarized as files, make its tree node, keep the project's notes.md as it was."""
    if chat_dirs is None:
        return 404, {"error": "episodes are not enabled"}
    try:
        body = json.loads(read_body() or b"{}")
        messages = body["messages"]
        if not isinstance(messages, list):
            raise ValueError("messages must be a list")
        paths = save_episode(
            chat_dirs, str(body["convId"]), body["index"], messages, str(body.get("summary", "")), str(body.get("title", "")),
            keep_private=(prefs.all().get(KEEP_MAIL_PREF) != "0") if prefs else True,
        )
    except (ValueError, KeyError, json.JSONDecodeError) as error:
        return 400, {"error": f"bad request: {error}"}
    try:
        tree = record_episode(chat_dirs, str(body["convId"]), body["index"], messages, str(body.get("summary", "")))  # the node and the manifest, made by code now
    except OSError as error:  # the episode is saved; a tree that could not be written must not fail the compaction (the next save or open makes it)
        sourcelog.write("memory-tree", "tree.failed", conv=str(body["convId"]), error=type(error).__name__)
        tree = {"manifest": "", "pending": False}
    paths["manifest"] = tree["manifest"]
    if tree["pending"] and upgrader is not None:
        upgrader.submit(str(body["convId"]))  # the model's pass: later, in the background, when the chat model is idle
    if (place := placement(chat_dirs, str(body["convId"]))).project and place.directory is not None:
        # Keep a copy of the project's notes.md as it was at this compaction, in its history/ (never another workspace's)
        snapshot(place.directory, f"episode-{int(body['index']):02d}")
    return 200, paths
