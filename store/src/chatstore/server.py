"""HTTP API for the UI. Listens on 127.0.0.1 only. Standard library only.

    POST /api/episodes {convId, index, messages, summary, title}   save the text a compaction summarized as files (episode_routes.py, with GET /api/episodes and /api/episodes/consolidate)
    POST /api/browser/run {action, ...}   the headless browser (browser.py)
    POST /api/chats/<id>/browser-upload {file}   the one file of the chat's work folder a page may be given, or why not (browser_upload.py); needs x-margin-ui
    POST /api/chats/<id>/browser-downloads {staged, name, host, contentType?} | /api/browser-downloads | /api/chats/<id>/browser-downloads/text {name, text}   move a download the app browser saved into the chat's work/downloads (browser_files.py, browser_files_routes.py); needs x-margin-ui
    GET  /api/search/config | POST /api/search/config {ownUrl?, braveKey?, clearBrave?}   which search engine is used; the POST needs x-margin-ui, the Brave key goes to the Keychain and is never returned
    POST /api/web/fetch {url, maxChars} | /api/web/search {query, count}   read a page / search the web as text (webtools.py)
    POST /api/outputs/read {id, offset, length}   a piece of a long tool result that was saved whole (digest.py), page token needed
    GET  /api/tasks[?open=1] | POST /api/tasks/create|update|delete|run|cancel-run   the task list: the assistant's work and what waits for review (tasks.py)
    GET  /api/updates?unread=1 | POST /api/updates/read|notified|clear   what scheduled jobs want you to know (updates.py)
    GET  /api/updates/needs?limit=3 | POST /api/updates/<id>/handle {how: done|opened|later, until?}   the urgent updates still waiting on you, and answering one; the POST needs x-margin-ui (updates_routes.py)
    GET  /api/connectors/health[?fresh=1]   the status of each Google account and MCP server (connectors/health.py): connected, sign_in_expired, not_responding, needs_setup, stopped, failed
    GET  /api/connectors/permissions | /api/connectors/<id>/permissions | /api/connectors/<id>/tools/<name>   what the assistant may do with each connector's tools (connectors/permissions.py)
    PUT  /api/connectors/<id>/permissions {groups?, tools?}   Blocked, Needs approval or Always allow; needs x-margin-ui
    GET  /api/connectors      what a task may be given access to (connectors/): id, label, description, readOnly, accounts you can tick, what it switches off
    GET  /api/schedule[?parent=CHAT] | /api/schedule/runs?job=ID    scheduled jobs (each with `parent`, the chat that made it, `parentTitle`, null once that chat is deleted, and `parentProject`, the name of the project that chat is in (null for a chat in no project);
                          ?parent= keeps only that chat's jobs; `recoverable` counts job folders that have no entry when the list is empty) and what their runs did; POST /api/schedule/
                          create|update|approve|run|stop|delete|rebuild  (rebuild needs x-margin-ui, and puts back the jobs that have a folder but no entry, never overwriting one, jobfolders.py; schedule.py: a job runs only after the person approves it; create takes an optional `parent` chat id, checked by jobparent.py)
    POST /api/models/switch {id} | switch/commit | switch/rollback {reason} | switch/ack   change the chat model safely (model_switch.py, model_switch_routes.py): the first three need the page token AND the desktop app's pairing token (x-bridge-token); ack needs x-margin-ui
    POST /api/models/delete {id} -> {freedBytes}   remove one installed model; refused (409, with a sentence) for the running one, the one MODEL_FILE names and one still downloading, any file the running or next model uses, and either side of a pending switch; an own or found file loses only its link; needs x-margin-ui (models_delete.py)
    POST /api/model/health/check   probe the chat model now (the desktop app's pairing token), the answer of GET /api/model/health
    GET  /api/models/state   {state: ok|loading|no-model|missing-file|failing|down, words, gaveUp, retry}: is there a chat model Margin can use at all (models_state.py)
    GET  /api/models   the models installed on this Mac (models.json), which one is running (active-model.json), the summary model; read only (models_routes.py)
    GET  /api/models/catalog   the chat models that can be downloaded, each with its fit band for this Mac, free-space check, the drafter and vision file it brings, and the one global summary model's state (models_catalog_routes.py)
    GET  /api/downloads/status | POST /api/downloads/start {id, summary?, use?} (use false: from Models, listed but not named in server.env) | start-summary {id} | start-embedding {id} | pause | resume | cancel {role?, deleteFile?} | skip | use-file {path} | choose-again   the chat model then the summary helper: state, bytes, speed, plain-words message per item; the POSTs need x-margin-ui (downloads_routes.py)
    GET  /api/board/templates | /api/board/templates/<name>   the whiteboard templates: Margin's own and the person's (board_templates.py)
    GET  /api/catchup | POST /api/catchup/run|seen   the built-in 'Catch me up' task: Home's topics, when it last really ran, run it now (catchup.py)
    POST /api/schedule/run-chat {job, run} -> {conversationId, created}   a run opened as a chat the person can continue; its scheduledRun holds parentConvId and its system message tells the model the job and the chat that made it (runchat.py; idempotent, 404 for an unknown job or run)
    POST /api/tasks/chat {id} -> {conversationId, created}   a task opened as a chat to ask about and answer in (taskchat.py; idempotent)
    GET  /api/model/activity?window=&points=&end=   the chat model's speed and context use: the last window, or the window ending at `end` (unix seconds, up to 30 days back) (model_activity.py)
    POST /api/model/waits {kind, newTokens, firstWordMs, totalMs, written, reasoningMs?}   the chat page's timing of one request (model_first_word.py)
    GET  /api/model/waits?window=&end=   the wait before each answer started (typical, slowest, by prompt size) and the reading speed, from llama-server's timing lines (model_waits.py)
    GET  /api/search/messages?q=&conv=&from=&to=&limit=&cursor=&group=chat&hl=1   ranked word search over every chat, a page of hits with snippets (fts.py); group=chat: one row per chat (the search dialog, fts_chats.py)
                 with hybrid search on, the first page of group=message (no cursor) is fused with the meaning list (hybrid_routes.py); the shape is the same
    GET  /api/search/hybrid/status   {mode: on|off, model: ready|missing|starting, queued_messages, queued_pages, embedded_messages, embedded_pages}: model_file: present|missing, reason: counts and words only, never text; not on the read channel (hybrid_indexer.py)
    POST /api/search/hybrid/remove   "Remove the meaning index": deletes the vectors, the queue and the stamp, keeps the model file; 409 while hybrid search is on or a download runs; needs x-margin-ui (hybrid_manage.py)
    GET  /api/notebook?conv=&what=index|page|search|resume | POST /api/notebook/sync {conv, messages} | POST /api/notebook/rebuild {conv} (a short or lost log is rebuilt from chats.db; sync and every read do it too) | POST /api/notebook/summarize {conv}   the chat's notebook (notebook.py)
    GET  /api/prefs | POST /api/prefs {key, value|null} | /api/prefs/import {items}   the app's settings file (prefs.py)
    GET  /api/ui-token   the per-start page token (only to an allowed UI origin); disconnect|tool|client|client/remove need it as x-margin-ui
    GET  /api/google/accounts | POST /api/google/exchange|disconnect|tool|client|client/remove   the connected Google accounts (email, scopes, needsReconnect: never a token) and
                          the Gmail, Calendar and other Google tools (google.py): they read, and the one change is cells of a Sheet (sheets_update, body {tool, args, convId}), which only PREPARES a change. exchange needs the desktop app's pairing token (x-bridge-token); client takes the Google client JSON file
    GET  /api/changes/<id> | POST /api/changes/approve {id, digest, signature}|deny {id, convId}|undo {id, convId}   a prepared change waiting for approval (changes.py, changes_routes.py): approve needs the desktop app's pairing token AND its signature; the rest need x-margin-ui
    POST /api/artifacts/reveal {chat, path}   where a chat's file is on disk, for Show in Finder (the desktop app's pairing token only: chat_reveal.py)
    GET  /api/artifacts?chat= | /api/artifacts/dir?chat=&path= | /api/artifacts/file?path=   this chat's files and its project's (chat_artifacts.py); without `chat`, the files in the whole sandbox work folder (artifacts.py)
    GET  /api/files/mac/places | /dir | /file | /resolve   browse this Mac (home, disks), listed and opened for the Files panel: the page token only (mac_browse.py)
    GET  /api/artifacts/roots?chat= | /api/artifacts/rootdir?chat=&root=&path= | /api/artifacts/rootfile?chat=&root=&path=   the folders attached to a chat (and its cwd), listed and opened for the Files panel: the page token only (chat_roots.py)
    POST /api/shell/run {command, timeout?, once?} with x-margin-ui and x-conversation-id -> {exit_code, output, timed_out, fence_refused, seconds}   one shell command inside the fence (shell_routes.py; 503 when the fence is not usable, never an unfenced run)
    POST /api/sandbox/run {command, timeout} | /reset | /stop | /start | /mode {mode}   the sandbox machine (sandbox.py); GET /api/sandbox is its status
    POST /api/summarize {messages, prompt, background?} -> {summary}    a small model writes the compaction summary (summarize_routes.py); background:true (a draft, needs x-margin-ui) is small-local-only and 409s when busy; the call stops when the page hangs up
    GET  /api/model/health               ok | loading | failing | down, with the server's own words when failing (model_health.py),
                                         plus `retry`: {phase idle|retrying|gave_up, attempt, of, nextInSeconds} (model_retry.py)
    POST /api/model/health/report {ok, error}   the chat page tells the store a real request failed (or worked again)
    POST /api/model/interactive          the person is typing or sending: background model work steps aside (model_gate.py)
    GET  /api/workspace/remembered                  the folder the desktop menu opened, the recent ones and its status (names only: no description, no notes); POST /api/workspace {path} sets it (null clears; needs x-margin-ui)
    GET  /api/defaults                              the built-in default principles text (principles.py) and the memory limits the page needs (limits.py `served`: the notes split, the folder caps)
    GET  /api/memory?conv=<chat>                    the tutor notes for the system message: me/, that chat's workspace notes (a project only) and its own folder (no conv: me/ only), and `parts`: one entry per file as offsets into the text; `folderText` and `folders`: the description of the folders attached to THAT chat's workspace (memory_folders.py)
    GET  /api/memory/tree?conv= | GET /api/memory/node?conv=&id= | POST /api/memory/backfill {conv}   the summary tree: ids and titles, one page, a node for every old compaction (memory_tree.py)
    GET  /api/memory/learned | POST /api/memory/learned-undo {run} | learned-answer {run, proposal, answer} | learned-remove {line} (need x-margin-ui)   what the scheduled consolidation changed in me/notes.md, Undo, and the answer to a proposed line (me_consolidate_routes.py)
    GET  /api/memory/about | chats?cursor=&limit= | chat?conv= | text?scope=&conv=&key= | part?conv=&id= | words?conv=&id=&offset= | POST /api/memory/me-note {key, text, base} (needs x-margin-ui)   the Memory page (memory_page.py)
    GET  /api/chats/<id>/attachments | /api/chats/<id>/attachments/<messageId>/<index>   the files attached in ONE chat with the folder each was taken from when the desktop app recorded it, and one attachment's bytes read from its message (chat_attachments.py); need x-margin-ui, refused on the read channel
    GET  /api/workspaces | one?id= | files?id=&limit= | of?conv= | with-folder?path= ; POST /api/workspaces/create|promote|move|leave|delete|attach|detach   the Projects pages (workspace_routes.py); the POSTs need x-margin-ui
    POST /api/memory/migrate {conv}                 move one chat's old notebook and episodes folders into its chat folder (the first open does it too)
    GET  /api/conversations/<id>/messages?limit=&cursor=&through=   a page of the chat's CURRENT branch, newest end first: {items, nextCursor, hasMore, leaf, siblings, system} (chat_path.py)
    GET  /api/<table>?order=<field>&desc=1        every document
    POST /api/<table>/get     {"ids": [...]}                     -> [doc|null, ...] in the same order
    POST /api/<table>/put     {"docs": [...]}                    insert or replace
    POST /api/<table>/add     {"docs": [...]}                    insert only; 409 if an id exists
    POST /api/<table>/patch   {"patches": [{"id", "set"?, "unset"?, "append"?, "remove"?, "expect"?}, ...]}   change named fields under the store lock (db_patch.py)
                                                       -> {"patched": [1|0, ...], "docs": [doc|null, ...]}; 409 {error, index, current} when an expect differs (nothing stays)
    POST /api/<table>/delete  {"ids": [...]}
    POST /api/<table>/query   {"field","op":"eq|in|gte|lt|between","value","sort"?}  -> [doc, ...]
    POST /api/<table>/delete-where {"field","op","value"}        -> {"deleted": n}

A request with the header `x-margin-access: read` (the assistant's read tools) is refused (403) on every POST, PUT and
PATCH except /api/<table>/get and /api/<table>/query, and allows only the GETs the tools use (/api/<table>, /api/search/messages, /api/notebook); any other value of the header is 400 (read_channel.py).
"""

from __future__ import annotations

import argparse
from datetime import datetime, timezone
import json
import socket
import select
import secrets
from collections.abc import Callable
import time
import os
import sys
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import parse_qs, urlparse

from .datadir import data_dir
from .downloads_api import DownloadManager
from .notify_guard import fallback_for
from .notify_send import send_notification
from .model_activity import ModelActivity
from .model_first_word import FirstWords
from .model_waits import ModelWaits
from .model_gate import ModelGate
from .model_switch import ModelSwitch
from .models_state import ModelsState
from .notebook import KEEP_MAIL_PREF, Notebook
from . import limits, webtools
from .digest import CHAT_CLIP, READ_DEFAULT, OutputStore, configure as configure_outputs, output_read
from . import chat_path
from .pager import clamp_limit
from .prefs import Prefs, PrefsError
from . import chat_artifacts, chat_dir, chat_reveal, chat_roots, file_noise, mac_browse
from .artifacts import ArtifactError, listing as artifact_listing, open_file as artifact_open
from .db import Conflict, Store
from .db_patch import ExpectFailed, validate as validate_patch
from .fence_jobs import JOBS, Job
from .fts import MARKS, Scope
from .memory import load_memory_parts, write_indexes
from .principles import CHAT_PRINCIPLES
from .consolidate import Consolidator
from .chatdirs import SAFE_ID, BadChatId, ChatDirs
from . import runlog, sourcelog, traces
from . import summarize_routes
from .providers import Providers
from .browser import HeadlessBrowser
from .bridge import POLL_SECONDS, BridgeError, SignedInBrowser
from .connectors import permissions_routes
from .connectors.health import HealthChecker
from .connectors.permissions import BLOCKED, MAX_BODY as permissions_MAX_BODY, ConnectorPermissions
from . import changes_routes
from .changes import ChangeBook
from .google import CHANGE_TOOLS, MAX_CLIENT_FILE, GoogleAccounts, GoogleError
from .keychain import Keychain, KeychainError, default_keychain
from . import board_routes, board_template_routes, browser_files_routes, browser_upload, catchup_routes, chat_attachments, downloads_routes, model_switch_routes, models_delete, models_routes, groups_to_projects, me_consolidate_routes, memory_page_routes, notebook_routes, pins_routes, search_config_routes, shell_jobs_routes, shell_routes, shell_start, tasks_routes, tree_routes, updates_routes, workspace_routes
from .node_writer import NodeWriter, local_of, make_writer
from .tree_upgrade import Upgrader
from .jobfolders import JobFolders, migrate
from .jobguard import make_refuse
from . import watcher_routes
from .version_hook import history_reason, keep_before_write
from .autopins import AutoPins
from .pin_observer import PinObserver
from .board import Boards
from .pins import PinStore
from .schedule import JobError, Scheduler
from .toolsources import routes as tool_routes
from .jobparent import check_parent, parent_project, parent_title
from .runchat import NotFound, open_run
from . import episode_routes
from .taskchat import open_task_chat
from .approval import ApprovalError
from .tasks import TaskError
from .approval import ApprovalError
from .updates import Updates
from .small_lane import SmallLane
from .pagetoken import HEADER as TOKEN_HEADER, MESSAGE as TOKEN_MESSAGE, matches as token_matches
from .sandbox import Sandbox, SandboxError
from .memory_folders import folder_list as folder_list_of, folders_for_chat, legacy_folder
from .memory_scopes import placement
from .workspace import WorkspaceFile
from .jobmoves import record_done, record_intent
from .workspace_ops import WorkspaceOps
from .workspaces import ConversationRules, Workspaces
from .workspace_notes import ensure as ensure_notes, legacy_allowed
from .folderguard import WRITE_TOOLS, FolderAccess, GuardRoots, check as guard_check
from . import prefs_routes
from .fence_grants import NO_GRANTS, GrantError, Grants
from .fence_headless import is_poisoned, parse_shell_grants
from .chat_forget import delete_and_forget, delete_where_and_forget
from .hybrid_args import add_arguments as add_embedding_arguments
from .hybrid_args import embedding_setup
from . import hybrid_manage
from .hybrid_indexer import HybridIndexer
from .hybrid_status import hybrid_status
from .hybrid_routes import HybridRoutes
from .local_access import LocalAccess
from .guardscope import aliases as data_aliases, allowed_private, attached_always
from .folderstate import status as folder_status
from .ondemand import OnDemandServer, exit_on_signals
from . import uitokenfile
from .transfer import TransferError, find_folders, transfer
from . import read_channel
from .buildid import source_build_id
from .instance import AlreadyRunning, Instance, acquire_lock, boot_time
from .workspaces_migrate import migration_half_done
from .launchagent import Launchd


GOOGLE_SOURCE = "google"  # the tool source the Google chat tools belong to (connectors/google_access.py)
REBUILD_MAX_BODY = 64 * 1024  # POST /api/schedule/rebuild takes no real input; a modest cap
DRAIN_CAP = 8 * 1024 * 1024  # a refused request body is read and discarded up to this much, so the refusal reaches a client that is still sending (see _refuse_unread)


class StoreHTTPServer(ThreadingHTTPServer):
    # The stdlib backlog is 5. The app opens ~8 requests at once whenever Home or a list loads; when the accept loop is busy the
    # extras overflow the queue and the OS resets them, which the app reports as "Can't reach the chat store" (C-250).
    request_queue_size = 128


def make_server(
    store: Store,
    port: int = 0,
    allowed_origins: set[str] | None = None,
    chat_dirs: ChatDirs | None = None,
    summary_url: str | None = None,
    summary_server: OnDemandServer | None = None,
    workspace_file: Path | None = None,
    consolidator: Consolidator | None = None,
    providers: Providers | None = None,
    notes_dir: Path | None = None,
    log_dir: Path | None = None,
    sandbox: Sandbox | None = None,
    headless: HeadlessBrowser | None = None,
    scheduler: Scheduler | None = None,
    prefs: Prefs | None = None,
    notebook: Notebook | None = None,
    activity: ModelActivity | None = None,
    waits: ModelWaits | None = None,
    bridge: SignedInBrowser | None = None,
    google: GoogleAccounts | None = None,
    notebook_summarizer: Callable[[str], str] | None = None,
    model_idle: Callable[[], bool] | None = None,
    keychain: Keychain | None = None,
    build: str | None = None,
    data_root: Path | None = None,
    home: Path | None = None,
    watcher: Launchd | None = None,
    instance: Instance | None = None,
    gate: ModelGate | None = None,
    health: HealthChecker | None = None,
    permissions: ConnectorPermissions | None = None,
    node_writer: NodeWriter | None = None,
    downloads: DownloadManager | None = None,
    tree_background: bool = True,
    small_lane: SmallLane | None = None,
    changes: ChangeBook | None = None,
    local_access: LocalAccess | None = None,
    indexer: HybridIndexer | None = None,
    background_jobs: bool = True,
    headless_shell: bool = False,
    shell_grants: Grants = NO_GRANTS,
) -> StoreHTTPServer:
    """allowed_origins: browser origins that may call this API. None means any local page.
    background_jobs: False skips three jobs: page summaries, tree-node upgrades and the pin observer (none waits for an idle model or calls one; the code-rule pins are unchanged). The scheduler (when-idle "Learn from my chats", Catch me up, approved agent jobs, all run against --agent-url) and the model health probe are separate: --no-schedule turns the scheduler off."""

    build_id = build or source_build_id(Path(__file__).parent)  # which code this process loaded (buildid.py)
    started_at = datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")
    workspace = WorkspaceFile(workspace_file) if workspace_file else None
    guard_home = home or Path.home()
    access = local_access or LocalAccess(prefs, data_root, (8123, 8124, port))  # "This is my own Mac" switches and Margin's own ports (local_access.py)
    access.write_mirror()
    folder_access = FolderAccess(prefs, data_root, guard_home) if prefs is not None and data_root is not None else None
    lane = small_lane or SmallLane()  # the small model does one job at a time (small_lane.py); main() shares its lane with the scheduled consolidation
    ui_token = secrets.token_urlsafe(32)  # new at every start; only the page's own origin can fetch it (GET /api/ui-token)
    if data_root is not None:  # S1: the CLI reads this start token from the file (uitokenfile.py)
        uitokenfile.write(data_root, ui_token)
    if not background_jobs:
        model_idle = None  # the notebook's page summaries answer "skipped" at once, with no wait
    # the model pass of the summary tree (memory_tree.py): in the background, one node at a time, only while the chat model is idle
    upgrader = Upgrader(chat_dirs, lambda: node_writer or make_writer(providers, local_of(summary_server, summary_url, lane)), model_idle,
                        background=tree_background) if chat_dirs is not None and background_jobs else None  # no upgrader: no model pass over the tree

    def private_allowed(conv_id: str, folder: str | None) -> list[Path]:
        """What this chat's file tools may reach inside the data folder (guardscope.py): the guard route and the page's pre-check both call this (the same list for a chat with a workspace)."""
        assert data_root is not None
        old_notes = [path for p in {folder} if p and notes_dir is not None for path in legacy_allowed(notes_dir, Path(p))]
        return allowed_private(chat_dirs or ChatDirs.at(data_root), conv_id, data_root, old_notes)

    def chat_names(ids: list[str]) -> dict[str, str]:
        """The names of these chats from the chat database (a chat deleted from the list has none): the Memory page's rows."""
        return {d["id"]: str(d.get("name") or "") for d in store.get_many("conversations", ids) if d}

    def old_pins(conv: str) -> object:
        """A chat's old `pinnedFacts` field (pins.py moves it into pins.jsonl once); None when the chat has no record yet."""
        found = store.get_many("conversations", [conv])
        return None if not found or found[0] is None else found[0].get("pinnedFacts", [])

    pin_store = PinStore(chat_dirs, old_pins) if chat_dirs is not None else None
    hybrid = HybridRoutes(indexer, store, notebook.index_file if notebook is not None else None) if indexer is not None else None  # fuses the two search replies when hybrid search is on (hybrid_routes.py)
    boards = Boards(chat_dirs, lambda conv: store.get_many("conversations", [conv])[0] is not None) if chat_dirs is not None else None  # a chat's whiteboard file (board.py)
    bound_rules = store.rules
    model_downloads = downloads if downloads is not None else DownloadManager((data_root or data_dir()) / "models")
    model_switch = ModelSwitch(data_root or data_dir(), jobs_running=lambda: scheduler.running() if scheduler is not None else [], downloading=model_downloads.running)
    if indexer is not None:
        model_downloads.on_embedding_ready = indexer.refresh  # a finished meaning-search download starts the worker at once (hybrid_indexer.py)
    model_downloads.switching = model_switch.pending  # no download starts, resumes or links a file while a switch is pending (it would rewrite server.env under it)
    if gate is not None:
        gate.switching = model_switch.pending  # background model work steps aside, and the retry countdown waits, while the model is being replaced
    models_state = ModelsState(data_root or data_dir(), model_downloads.server_env, gate.retry.answer, guard_home) if gate is not None else None  # is there a chat model at all (models_state.py)
    ops = WorkspaceOps(store, Workspaces(chat_dirs, guard_home), bound_rules, chat_dirs) if chat_dirs is not None and isinstance(bound_rules, ConversationRules) else None
    if ops is not None:
        ops.recover()  # a move that was cut off is finished before the first request (workspace_ops.py)
        if scheduler is not None:
            if scheduler.book.folders is not None:
                scheduler.book.folders.bind_chats(lambda conv: store.get_many("conversations", [conv])[0] is not None)
            ops.detach_jobs = lambda ids: scheduler.detach_chats(ids, ops.keeps_jobs)
            scheduler.finish_recorded_detaches(store, ops.keeps_jobs)  # a chat delete that was cut off before its jobs moved is finished (jobmoves.py)
        try:
            groups_to_projects.convert(store, ops)  # sidebar groups became projects (Q2): each group with chats is a project now, and the group is gone
        except (OSError, ValueError) as error:
            sourcelog.write("workspaces", "group.convert_failed", error=type(error).__name__)
    # the model observer for automatic pins (pin_observer.py, P7): the summary-writer choice, only while the chat model is idle; without an idle check it never runs
    observer = PinObserver(model_idle or (lambda: False), lambda: node_writer or make_writer(providers, local_of(summary_server, summary_url, lane)),
                           background=background_jobs) if model_idle is not None or not background_jobs else None
    auto_pins = AutoPins(pin_store, prefs, observer=observer) if pin_store is not None else None  # automatic pins: code rules, then the model observer (autopins.py)

    class Handler(BaseHTTPRequestHandler):
        def _cors(self) -> None:
            origin = self.headers.get("Origin")
            if origin and (allowed_origins is None or origin in allowed_origins):
                self.send_header("Access-Control-Allow-Origin", origin)
                self.send_header("Access-Control-Allow-Headers", "content-type, x-margin-ui, x-conversation-id, x-margin-access")
                self.send_header("Access-Control-Allow-Methods", "GET, POST, PUT, PATCH, DELETE, OPTIONS")

        def _send(self, status: int, body: object) -> None:
            data = json.dumps(body).encode()
            try:
                self.send_response(status)
                self._cors()
                self.send_header("content-type", "application/json")
                self.send_header("content-length", str(len(data)))
                self.end_headers()
                self.wfile.write(data)
            except (BrokenPipeError, ConnectionResetError):
                # the page stopped waiting (a reload, or its own time limit) before the answer was ready: nothing
                # is lost, so a short line instead of a traceback
                sys.stderr.write(f"chatstore: the page left before the answer to {self.path.split('?')[0]} was sent\n")

        def _refuse_unread(self, status: int, body: object, length: int) -> None:
            """Answer a request whose body is being refused (too big) WITHOUT reading it as data. The unread bytes are
            first read and thrown away, up to DRAIN_CAP: closing a socket that still holds unread bytes makes the OS
            reset the connection, and a client still sending then gets "connection reset" instead of this answer.
            A body past the cap is not drained (the reset is then the honest outcome for an abusive size)."""
            left = min(max(length, 0), DRAIN_CAP)
            try:
                while left > 0:
                    chunk = self.rfile.read(min(left, 65536))
                    if not chunk:
                        break
                    left -= len(chunk)
            except OSError:
                pass
            self._send(status, body)

        def _artifact_file(self, query: str) -> None:
            """One artifact's bytes. Served under a CSP sandbox and nosniff, so even a file the model wrote to look
            like a page cannot run script at this address (see artifacts.py)."""
            path = parse_qs(query).get("path", [""])[0]
            if path.startswith(chat_artifacts.PREFIX):  # a file of a chat's own folder
                if chat_dirs is None:
                    return self._send(404, {"error": "no such file"})
                try:
                    data, content_type = chat_artifacts.open_file(chat_dirs, path)
                except ArtifactError as error:
                    return self._send(404, {"error": str(error)})
                return self._serve_artifact(data, content_type)
            if sandbox is None:
                return self._send(404, {"error": "the sandbox is not enabled"})
            try:
                data, content_type = artifact_open(sandbox.work, path)
            except ArtifactError as error:
                return self._send(404, {"error": str(error)})
            return self._serve_artifact(data, content_type)

        def _serve_artifact(self, data: bytes, content_type: str) -> None:
            self.send_response(200)
            self._cors()
            self.send_header("content-type", content_type)
            self.send_header("content-length", str(len(data)))
            self.send_header("x-content-type-options", "nosniff")
            self.send_header("content-security-policy", "sandbox; default-src 'none'; img-src 'self' data:; style-src 'unsafe-inline'")
            self.send_header("cache-control", "no-store")
            self.end_headers()
            self.wfile.write(data)

        def _token_refused(self) -> bool:
            """The one page-token check (pagetoken.py): True after answering 403 when the request does not carry this start's token. A missing or empty header is refused too."""
            if token_matches(self.headers.get(TOKEN_HEADER), ui_token):
                return False
            self._send(403, {"error": TOKEN_MESSAGE})
            return True

        def _caller(self) -> tuple[bool, bool]:
            """(the page, the desktop app): the page token matches, and the pairing token the desktop app sent matches. Neither answers 403 here; the route decides."""
            page = token_matches(self.headers.get(TOKEN_HEADER), ui_token)
            desktop = False
            token = self.headers.get("x-bridge-token")
            if token is not None and bridge is not None:
                try:
                    bridge.check(token)
                    desktop = True
                except BridgeError:
                    pass
            return page, desktop

        def _model_switch_post(self, action: str) -> None:
            """POST /api/models/switch|switch/commit|switch/rollback|switch/ack (model_switch_routes.py): the page token, and for the first three the desktop app's pairing token too."""
            if self.headers.get("content-type", "").split(";")[0].strip() != "application/json":
                return self._send(415, {"error": "content-type must be application/json"})
            try:
                length = int(self.headers.get("content-length", 0))
            except ValueError:
                length = -1
            if length < 0 or length > model_switch_routes.MAX_BODY:
                return self._refuse_unread(413, {"error": "That request is too big."}, length)
            try:
                body = json.loads(self.rfile.read(length) or b"{}")
            except ValueError:
                body = None
            if not isinstance(body, dict):
                return self._send(400, {"error": "send a JSON object"})
            self._send(*model_switch_routes.post(model_switch, action, body, *self._caller()))

        def _model_health_check(self) -> None:
            """POST /api/model/health/check: a fresh look at the chat model, for the desktop app's wait after a switch (pairing token only)."""
            _page, desktop = self._caller()
            if not desktop:
                return self._send(403, {"error": "this needs the desktop app's pairing token"})
            if gate is None:
                return self._send(404, {"error": "not tracked"})
            self._send(200, gate.health.recheck())

        def _changes_post(self, action: str) -> None:
            """POST /api/changes/approve|deny|undo (changes_routes.py). Approving needs the desktop app's pairing token and its signature."""
            if self.headers.get("content-type", "").split(";")[0].strip() != "application/json":
                return self._send(415, {"error": "content-type must be application/json"})
            try:
                length = int(self.headers.get("content-length", 0))
            except ValueError:
                length = -1
            if length < 0 or length > changes_routes.MAX_BODY:
                return self._refuse_unread(413, {"error": "That request is too big."}, length)
            try:
                body = json.loads(self.rfile.read(length) or b"{}")
            except ValueError:
                body = None
            if not isinstance(body, dict):
                return self._send(400, {"error": "send a JSON object"})
            self._send(*changes_routes.post(changes, scheduler.approver.verify_change if scheduler else None, action, body, *self._caller()))

        def _own_name(self) -> bool:
            """Only a request addressed to this server by its own name (127.0.0.1 or localhost) is answered. A web page
            on another name that was made to point at 127.0.0.1 (DNS rebinding) sends its own name in Host and gets 403,
            so it cannot read or change chats, the folder or the sandbox, whatever address it was reached at."""
            host = (self.headers.get("Host") or "").rsplit(":", 1)[0].strip("[]").lower()
            if host in ("127.0.0.1", "localhost", "::1"):
                return True
            self._send(403, {"error": "this server only answers requests addressed to 127.0.0.1 or localhost"})
            return False

        def do_OPTIONS(self) -> None:
            if not self._own_name():
                return
            self.send_response(204)
            self._cors()
            self.end_headers()

        def _do_DELETE(self) -> None:
            if not self._own_name():
                return
            url = urlparse(self.path)
            parts = url.path.strip("/").split("/")
            if parts == ["api", "shell", "jobs"]:
                return self._shell_jobs("DELETE", parts, url.query)
            self._send(404, {"error": "not found"})

        def _do_GET(self) -> None:
            if not self._own_name():
                return
            url = urlparse(self.path)
            parts = url.path.strip("/").split("/")
            if parts == ["health"]:
                return self._send(200, {"ok": True, "build": build_id, "started": started_at})
            if parts == ["api", "defaults"]:
                return self._send(200, {"principles": CHAT_PRINCIPLES, "limits": limits.served()})
            if parts == ["api", "memory"]:
                return self._memory_get(url.query)
            if parts == ["api", "memory", "tree"]:
                return self._send(*tree_routes.tree_get(chat_dirs, url.query, upgrader))
            if parts == ["api", "memory", "node"]:
                return self._send(*tree_routes.node_get(chat_dirs, url.query))
            if parts == ["api", "pins"]:
                return self._send(*pins_routes.get(pin_store, url.query, auto_pins))  # a chat's pins (pins.py); the first open moves the old pinnedFacts in
            if len(parts) == 4 and parts[:2] == ["api", "chats"] and parts[3] == "board":
                return self._send(*board_routes.get(boards, parts[2]))  # a chat's whiteboard (board.py)
            if len(parts) == 4 and parts[:2] == ["api", "chats"] and parts[3] == "attachments":
                return None if self._token_refused() else self._send(*chat_attachments.get(store, parts[2], guard_home))  # the files dropped into ONE chat and where each came from (chat_attachments.py)
            if len(parts) == 6 and parts[:2] == ["api", "chats"] and parts[3] == "attachments":
                refused = None if self._token_refused() else chat_attachments.open_file(store, parts[2], parts[4], parts[5], self._serve_artifact)  # ONE attachment's bytes, read from the message (chat_attachments.py)
                return None if refused is None else self._send(*refused)
            if len(parts) == 4 and parts[:2] == ["api", "chats"] and parts[3] == "browser-downloads":
                return self._send(*browser_files_routes.get(chat_dirs, parts[2]))  # where each download of a chat came from (browser_files.py)
            if parts == ["api", "memory", "learned"]:
                return self._send(*me_consolidate_routes.get(chat_dirs, scheduler, chat_names))  # what the scheduled consolidation changed in me/notes.md (me_consolidate_routes.py)
            if len(parts) == 3 and parts[:2] == ["api", "memory"] and parts[2] in ("about", "chats", "chat", "text", "part", "words", "files", "file", "version"):
                return self._send(*memory_page_routes.get(chat_dirs, chat_names, parts[2], url.query))  # the Memory page (memory_page.py)
            if parts[:2] == ["api", "workspaces"] and len(parts) <= 3 and (len(parts) == 2 or parts[2] in ("one", "files", "of", "with-folder")):
                return self._send(*workspace_routes.get(ops, parts[2] if len(parts) == 3 else "", url.query))
            if parts == ["api", "workspace", "remembered"]:
                # the folder the desktop menu opened and the folders it opened before: names only, no description and no notes (what a chat is told about its folders is
                # `GET /api/memory?conv=`, per chat). W4 replaces this with "open a folder as a project".
                saved = workspace.saved() if workspace else None
                return self._send(200, {"path": workspace.current() if workspace else None, "recent": workspace.recent() if workspace else [], "saved": saved,
                                        "status": folder_status(saved) if saved else "none"})
            if parts == ["api", "episodes"]:
                return self._episode_notes(url.query)
            if parts == ["api", "episodes", "consolidate"]:
                return self._merge_status(url.query)
            if parts == ["api", "model", "health"]:  # is the model really working, not just alive (model_health.py)
                if gate is None:
                    return self._send(404, {"error": "not tracked"})
                return self._send(200, gate.retry.answer())
            if parts == ["api", "models", "state"]:  # is there a chat model Margin can use at all: ok | loading | no-model | missing-file | failing | down (models_state.py)
                if models_state is None:
                    return self._send(404, {"error": "not tracked"})
                return self._send(200, models_state.state())
            if parts == ["api", "model", "activity"]:  # the chat model's speed and context use over time (model_activity.py)
                if activity is None:
                    return self._send(404, {"error": "not recorded"})
                return self._send(*activity.answer(url.query))
            if parts == ["api", "model", "waits"]:  # the wait before each answer started, from llama-server's timing lines (model_waits.py)
                if waits is None:
                    return self._send(404, {"error": "not recorded"})
                return self._send(*waits.answer(url.query))
            if parts == ["api", "notebook"]:
                return self._notebook_get(url.query)
            if parts == ["api", "prefs"]:
                if prefs is None:
                    return self._send(404, {"error": "settings are not kept here"})
                return self._send(200, {"items": prefs.all()})
            if parts == ["api", "artifacts"] and "chat" in parse_qs(url.query, keep_blank_values=True):  # one chat's files, and its project's (chat_artifacts.py)
                return self._send(*chat_artifacts.answer(chat_dirs, ops, parse_qs(url.query, keep_blank_values=True)["chat"][0], file_noise.wants_hidden(url.query)))
            if parts == ["api", "artifacts"]:
                if sandbox is None:
                    return self._send(200, {"files": [], "root": None})
                return self._send(200, {"files": artifact_listing(sandbox.work, None, file_noise.skip_for(file_noise.wants_hidden(url.query))), "root": str(sandbox.work)})
            if parts[:3] == ["api", "shell", "jobs"]:
                return self._shell_jobs("GET", parts, url.query)
            if parts == ["api", "shell", "mode"]:
                return None if self._token_refused() else self._send(*shell_routes.mode(headless_shell, shell_grants))
            if parts == ["api", "artifacts", "roots"]:  # the folders a chat works in, for the Files panel: the page's token only (chat_roots.py)
                return None if self._token_refused() else self._send(*chat_roots.roots(chat_dirs, store, guard_home, url.query))
            if parts == ["api", "files", "mac", "places"]:  # browse this Mac: the page's token only (mac_browse.py)
                return None if self._token_refused() else self._send(*mac_browse.places(chat_dirs, guard_home))
            if parts == ["api", "files", "mac", "dir"]:
                return None if self._token_refused() else self._send(*mac_browse.listing(chat_dirs, guard_home, url.query))
            if parts == ["api", "files", "mac", "resolve"]:
                return None if self._token_refused() else self._send(*mac_browse.resolve(guard_home, url.query))
            if parts == ["api", "files", "mac", "file"]:
                refused = None if self._token_refused() else mac_browse.open_file(guard_home, url.query, self._serve_artifact)
                return None if refused is None else self._send(*refused)
            if parts == ["api", "artifacts", "rootdir"]:
                return None if self._token_refused() else self._send(*chat_roots.listing(chat_dirs, store, guard_home, url.query))
            if parts == ["api", "artifacts", "rootfile"]:
                refused = None if self._token_refused() else chat_roots.open_file(chat_dirs, store, guard_home, url.query, self._serve_artifact)
                return None if refused is None else self._send(*refused)
            if parts == ["api", "artifacts", "dir"]:
                return self._send(*chat_dir.answer(chat_dirs, url.query))
            if parts == ["api", "artifacts", "file"]:
                return self._artifact_file(url.query)
            if parts == ["api", "sandbox"]:
                if sandbox is None:
                    return self._send(404, {"error": "the sandbox is not enabled"})
                return self._send(200, {**sandbox.status(), "denied": sandbox.denied(20)})
            if parts == ["api", "log"]:
                if log_dir is None:
                    return self._send(404, {"error": "not enabled"})
                query = parse_qs(url.query)
                try:
                    count = max(1, min(500, int(query.get("tail", ["100"])[0])))
                except ValueError:
                    count = 100
                return self._send(200, runlog.tail(log_dir, count, query.get("kind", [None])[0], query.get("conv", [None])[0]))
            if parts == ["api", "logs", "sources"]:  # every log file the Logs tab may show (sourcelog.SOURCES): the only list
                if log_dir is None:
                    return self._send(404, {"error": "not enabled"})
                return self._send(200, {"sources": sourcelog.listing(log_dir), "folder": str(log_dir)})
            if parts == ["api", "logs", "tail"]:  # one listed source's lines, a page at a time (`before` is the byte cursor the last answer gave)
                if log_dir is None:
                    return self._send(404, {"error": "not enabled"})
                query = parse_qs(url.query)
                name = query.get("file", ["store"])[0]
                try:
                    lines = max(10, min(2000, int(query.get("lines", ["300"])[0])))
                    before = int(query["before"][0]) if "before" in query else None
                    after = int(query["after"][0]) if "after" in query else None
                except ValueError:
                    return self._send(400, {"error": "lines, before and after must be numbers"})
                got = sourcelog.read(log_dir, name, lines, before, after)
                if got is None:
                    return self._send(400, {"error": f"file is one of {['all', *sourcelog.BY_ID]}"})
                return self._send(200, {"file": name, **got})
            if parts == ["api", "summarizer"]:
                if providers is None:
                    return self._send(404, {"error": "not enabled"})
                return self._send(200, providers.describe())
            if parts == ["api", "updates"]:
                if scheduler is None or scheduler.updates is None:
                    return self._send(404, {"error": "updates are not enabled"})
                query = parse_qs(url.query)
                try:
                    size = clamp_limit(query.get("limit", [None])[0], 100)
                    return self._send(200, scheduler.updates.list(query.get("unread") == ["1"], size, query.get("client") == ["desktop"], query.get("cursor", [None])[0]))
                except ValueError as error:
                    return self._send(400, {"error": str(error)})
            if parts == ["api", "updates", "needs"]:
                return self._send(*updates_routes.needs(scheduler.updates if scheduler else None, url.query))
            if parts[:2] == ["api", "downloads"]:
                return self._send(*downloads_routes.get(model_downloads, parts))
            if parts[:2] == ["api", "models"]:
                return self._send(*models_routes.get(data_root or data_dir(), parts, model_switch, lambda: gate is not None and gate.slot_state() == "busy", model_downloads))
            if parts[:3] == ["api", "board", "templates"]:
                return self._send(*board_template_routes.get(data_root or data_dir(), parts))
            if parts[:2] == ["api", "catchup"]:
                return self._send(*catchup_routes.get(scheduler, parts))
            if parts == ["api", "tasks"]:
                return self._send(*tasks_routes.get(scheduler.tasks if scheduler else None, url.query))
            if len(parts) == 3 and parts[:2] == ["api", "changes"]:
                return self._send(*changes_routes.get(changes, parts[2], url.query, *self._caller()))
            if parts == ["api", "google", "client"]:
                if google is None:
                    return self._send(404, {"error": "Google accounts are not enabled"})
                token = self.headers.get("x-bridge-token")
                try:
                    if token is not None and bridge is not None:
                        bridge.check(token)  # the desktop app's pairing token: it may also read the whole client id
                except BridgeError as error:
                    return self._send(403, {"error": str(error)})
                return self._send(200, google.client_info(full=token is not None))
            if parts == ["api", "ui-token"]:
                origin = self.headers.get("Origin")
                if allowed_origins is None or not origin or origin not in allowed_origins or self.headers.get("Sec-Fetch-Site") not in ("same-origin", "same-site"):
                    return self._send(403, {"error": "the page token is only given to the app's own page"})
                return self._send(200, {"token": ui_token})
            if parts == ["api", "watcher"]:
                return self._watcher_info()
            if parts == ["api", "search", "config"]:
                return self._send(200, search_config_routes.config(prefs, keychain))
            if parts == ["api", "search", "messages"]:
                return self._search_messages(parse_qs(url.query))
            if parts == ["api", "search", "hybrid", "status"]:
                return self._send(200, hybrid_status(indexer))  # counts and words only, no text (hybrid_status.py)
            if parts == ["api", "google", "accounts"]:
                if google is None:
                    return self._send(404, {"error": "Google accounts are not enabled"})
                return self._send(200, {"accounts": google.accounts()})
            if parts == ["api", "bridge", "next"]:
                return self._bridge_next(parse_qs(url.query))
            if parts == ["api", "connectors", "health"]:
                if health is None:
                    return self._send(404, {"error": "connector health is not enabled"})
                return self._send(200, {"health": health.check_all(fresh=parse_qs(url.query).get("fresh") == ["1"])})
            if (reply := permissions_routes.route_get(permissions, scheduler.catalog if scheduler else None, parts)) is not None:
                return self._send(*reply)
            if parts == ["api", "connectors"]:
                if scheduler is None:
                    return self._send(404, {"error": "scheduled jobs are not enabled"})
                return self._send(200, {"connectors": scheduler.book.registry.describe()})
            if parts[:2] == ["api", "tool-sources"]:  # the live tool catalog (toolsources/routes.py)
                return self._send(*tool_routes.get(scheduler.catalog if scheduler else None, parts))
            if parts == ["api", "schedule", "approver"]:
                return self._send(200, {"public": scheduler.approver.public() if scheduler else None})
            if parts[:2] == ["api", "schedule"] and len(parts) <= 3:
                return self._schedule_get(parts[2] if len(parts) == 3 else "", parse_qs(url.query))
            if len(parts) == 4 and parts[:2] == ["api", "conversations"] and parts[3] == "messages":  # a page of a chat's current branch (chat_path.py)
                return self._send(*chat_path.route_get(store, parts[2], parse_qs(url.query)))
            if len(parts) == 2 and parts[0] == "api":
                query = parse_qs(url.query)
                try:
                    if "limit" in query or "cursor" in query:  # a page; without either, the old whole list (old clients)
                        return self._send(200, store.page(parts[1], query.get("order", ["lastModified" if parts[1] == "conversations" else "id"])[0], query.get("desc", ["1"]) == ["1"],
                                                          query.get("limit", [None])[0], query.get("cursor", [None])[0], query.get("only", [None])[0],
                                                          None if "archived" not in query else query["archived"] == ["1"],
                                                          None if "runs" not in query else query["runs"] == ["1"], query.get("q", [None])[0],
                                                          self._scope(query)))
                    return self._send(
                        200,
                        store.all(parts[1], query.get("order", [None])[0], query.get("desc") == ["1"]),
                    )
                except ValueError as error:
                    return self._send(400, {"error": str(error)})
            self._send(404, {"error": "not found"})

        def do_PATCH(self) -> None:
            self._guarded(self._do_PATCH)

        def _do_PATCH(self) -> None:
            """PATCH /api/pins: edit the words of one pin (pins.py). Needs the page token."""
            if not self._own_name():
                return
            if urlparse(self.path).path.strip("/").split("/") != ["api", "pins"]:
                return self._send(404, {"error": "not found"})
            self._pins_body(pins_routes.patch)

        def _do_PUT(self) -> None:
            """PUT /api/connectors/<id>/permissions: what the assistant may do with a connector's tools. Needs the page token."""
            if not self._own_name():
                return
            parts = urlparse(self.path).path.strip("/").split("/")
            if board_routes.is_route(parts):
                return self._board_put(parts)
            if not permissions_routes.is_put(parts):
                return self._send(404, {"error": "not found"})
            if self._token_refused():
                return
            if self.headers.get("content-type", "").split(";")[0].strip() != "application/json":
                return self._send(415, {"error": "content-type must be application/json"})
            try:
                length = int(self.headers.get("content-length", 0))
            except ValueError:
                length = -1
            if length < 0 or length > permissions_MAX_BODY:
                return self._refuse_unread(413, {"error": "That request is too big."}, length)
            try:
                body = json.loads(self.rfile.read(length) or b"{}")
            except ValueError:
                return self._send(400, {"error": "send a JSON object"})
            return self._send(*permissions_routes.route_put(permissions, scheduler.catalog if scheduler else None, parts, body))

        def _do_POST(self) -> None:
            if not self._own_name():
                return
            parts = urlparse(self.path).path.strip("/").split("/")
            if parts == ["api", "summarize"]:
                return self._send(*summarize_routes.handle_request(self, providers, summary_server, summary_url, lane, lambda: token_matches(self.headers.get(TOKEN_HEADER), ui_token)))
            if parts == ["api", "model", "health", "report"]:  # a real chat request failed with a server error, or worked again
                if gate is None:
                    return self._send(404, {"error": "not tracked"})
                body = self._json_body()
                if body is None:
                    return
                if body.get("ok") is True:
                    gate.health.note_success()
                elif body.get("ok") is False and isinstance(body.get("error"), str):
                    gate.health.note_failure(body["error"])
                else:
                    return self._send(400, {"error": "say ok true, or ok false with the error text"})
                return self._send(200, gate.health.check())
            if parts == ["api", "model", "waits"]:  # the chat page timed a request: first visible word, numbers only (model_first_word.py)
                if waits is None or waits.first is None:
                    return self._send(404, {"error": "not recorded"})
                body = self._json_body()
                if body is None:
                    return
                problem = waits.first.add(body)
                return self._send(400, {"error": problem}) if problem else self._send(200, {"ok": True})
            if parts == ["api", "model", "interactive"]:  # the person is typing or sending: background model work steps aside (model_gate.py)
                return self._send(200, {"ok": True, "cancelled": gate.interactive() if gate is not None else 0})
            if parts == ["api", "artifacts", "reveal"]:  # where a chat's file is on disk: the desktop app's pairing token only (chat_reveal.py)
                desktop = self._caller()[1]
                if desktop and (problem := chat_reveal.length_problem(self.headers.get("content-length"))):
                    return self._send(*problem)
                body = self._json_body() if desktop else {}
                return None if body is None else self._send(*chat_reveal.post(chat_dirs, body, desktop))
            if parts == ["api", "workspace"]:
                return self._set_workspace()
            if parts == ["api", "episodes"]:
                return self._save_episode()
            if parts == ["api", "episodes", "consolidate"]:
                return self._consolidate()
            if parts == ["api", "summarizer"]:
                return self._choose_summarizer()
            if parts == ["api", "log"]:
                return self._log_event()
            if parts == ["api", "chatfolder"]:
                return self._chat_folder()
            if parts == ["api", "folders", "status"]:
                return self._folders_status()
            if parts in (["api", "folderguard", "check"], ["api", "folderguard", "allow"]):
                return self._folder_guard(parts[2])
            if parts == ["api", "folder", "find"] or parts == ["api", "folder", "transfer"]:
                return self._folders(parts[2])
            if len(parts) == 3 and parts[:2] == ["api", "sandbox"] and parts[2] in ("run", "check", "reset", "mode", "stop", "start"):
                return self._sandbox(parts[2])
            if parts == ["api", "shell", "run"]:
                return self._shell()
            if parts == ["api", "shell", "stream"]:
                return self._shell(stream=True)
            if parts == ["api", "shell", "jobs", "detach"]:
                return self._shell_jobs("POST", parts, "")
            if parts == ["api", "browser", "run"]:
                return self._headless()
            if len(parts) == 3 and parts[:2] == ["api", "changes"] and parts[2] in ("approve", "deny", "undo"):
                return self._changes_post(parts[2])
            if len(parts) == 4 and parts[:3] == ["api", "models", "switch"] and parts[3] in ("commit", "rollback", "ack"):
                return self._model_switch_post(parts[3])
            if parts == ["api", "models", "switch"]:
                return self._model_switch_post("switch")
            if parts == ["api", "model", "health", "check"]:
                return self._model_health_check()
            if len(parts) == 3 and parts[:2] == ["api", "google"] and parts[2] in ("exchange", "disconnect", "tool", "client"):
                return self._google_post(parts[2])
            if parts == ["api", "google", "client", "remove"]:
                return self._google_post("client-remove")
            if parts == ["api", "bridge", "hello"] or parts == ["api", "bridge", "result"]:
                return self._bridge_post(parts[2])
            if len(parts) == 4 and parts[:3] == ["api", "schedule", "approver"] and parts[3] in ("challenge", "replace"):
                return self._approver_replace(parts[3])
            if len(parts) == 3 and parts[:2] == ["api", "models"] and parts[2] == "delete":
                return self._ui_post(models_delete.MAX_BODY, lambda raw: models_routes.post(data_root or data_dir(), parts[2], raw, model_downloads, model_downloads.server_env))
            if parts == ["api", "search", "hybrid", "remove"]:
                return self._ui_post(hybrid_manage.MAX_BODY, lambda raw: hybrid_manage.remove(indexer, model_downloads.running, raw))  # "Remove the meaning index" (Settings): vectors only, never the model file
            if len(parts) == 3 and parts[:2] == ["api", "downloads"] and parts[2] in downloads_routes.ACTIONS:
                return self._ui_post(downloads_routes.MAX_BODY, lambda raw: downloads_routes.post(model_downloads, parts[2], raw))
            if parts[:2] == ["api", "catchup"]:
                return self._catchup_post(parts)
            if len(parts) == 3 and parts[:2] == ["api", "schedule"]:
                return self._schedule_post(parts[2])
            if parts == ["api", "tools", "suggest"]:
                return self._tools_suggest()
            if parts == ["api", "notebook", "sync"]:
                return self._notebook_sync()
            if parts == ["api", "notebook", "rebuild"]:
                return self._notebook_rebuild()
            if parts == ["api", "memory", "backfill"]:
                return self._memory_backfill()
            if parts == ["api", "memory", "me-note"]:
                return self._memory_me_note()
            if parts in (["api", "memory", "learned-undo"], ["api", "memory", "learned-answer"], ["api", "memory", "learned-remove"]):
                return self._memory_learned(parts[2].removeprefix("learned-"))
            if len(parts) == 3 and parts[:2] == ["api", "workspaces"] and parts[2] in workspace_routes.ACTIONS:
                return self._workspaces_post(parts[2])
            if len(parts) == 3 and parts[:2] == ["api", "pins"] and parts[2] in pins_routes.ACTIONS:
                return self._pins_post(parts[2])
            if len(parts) == 4 and parts[:2] == ["api", "chats"] and parts[3] == "browser-upload":
                return self._ui_post(browser_upload.MAX_BODY, lambda raw: browser_upload.post(chat_dirs, parts[2], raw))
            if parts == ["api", "browser-downloads"]:
                return self._ui_post(browser_files_routes.max_body("save"), lambda raw: browser_files_routes.post(chat_dirs, None, "save", raw))
            if len(parts) in (4, 5) and parts[:2] == ["api", "chats"] and parts[3] == "browser-downloads" and (len(parts) == 4 or parts[4] == "text"):
                action = "save" if len(parts) == 4 else "text"
                return self._ui_post(browser_files_routes.max_body(action), lambda raw: browser_files_routes.post(chat_dirs, parts[2], action, raw))
            if parts == ["api", "memory", "migrate"]:
                return self._memory_migrate()
            if parts in (["api", "watcher", "install"], ["api", "watcher", "remove"]):
                return self._watcher_post(parts[2])
            if parts == ["api", "search", "config"]:
                return self._search_config_post()
            if parts == ["api", "web", "fetch"] or parts == ["api", "web", "search"]:
                return self._web_post(parts[2])
            if parts == ["api", "outputs", "read"]:
                return self._outputs_read()
            if parts == ["api", "notebook", "summarize"]:
                return self._notebook_summarize()
            if parts == ["api", "prefs"] or parts == ["api", "prefs", "import"]:
                return self._prefs_post(len(parts) == 3)
            if len(parts) == 4 and parts[:2] == ["api", "updates"] and parts[3] == "handle":
                return self._updates_handle(parts[2])
            if len(parts) == 3 and parts[:2] == ["api", "updates"]:
                return self._updates_post(parts[2])
            if len(parts) == 3 and parts[:2] == ["api", "tasks"]:
                return self._tasks_post(parts[2])
            if len(parts) != 3 or parts[0] != "api":
                return self._send(404, {"error": "not found"})
            # A web page on another site can send a "simple" POST without asking permission first.
            # Requiring a JSON content type forces the browser to ask (and be refused) instead.
            if self.headers.get("content-type", "").split(";")[0].strip() != "application/json":
                return self._send(415, {"error": "content-type must be application/json"})
            _, table, action = parts
            try:
                body = json.loads(self.rfile.read(int(self.headers.get("content-length", 0))) or b"{}")
                if action == "get":
                    return self._send(200, store.get_many(table, body["ids"]))
                if action == "put":
                    store.put(table, body["docs"])
                    return self._send(200, {"ok": True})
                if action == "add":
                    store.add(table, body["docs"])
                    return self._send(200, {"ok": True})
                if action == "patch":
                    docs = store.patch(table, validate_patch(table, body))
                    return self._send(200, {"patched": [0 if d is None else 1 for d in docs], "docs": docs})
                if action == "delete":
                    recorded = record_intent(scheduler.book.folders.dirs, [c for c in body["ids"] if isinstance(c, str)]) if table == "conversations" and scheduler is not None and scheduler.book.folders is not None else None
                    delete_and_forget(store, table, body["ids"], notebook, chat_dirs, indexer)  # a deleted chat also leaves the notebook, episode and vector files (chat_forget.py)
                    if table == "conversations" and scheduler is not None:
                        scheduler.detach_chats(body["ids"], ops.keeps_jobs if ops is not None else None)  # a deleted chat keeps its scheduled jobs: they move to its project's jobs/, else me/jobs/ (jobmoves.py)
                        if recorded is not None and scheduler.book.folders is not None and not any(j.get("parent") in body["ids"] for j in scheduler.book.list()):
                            record_done(scheduler.book.folders.dirs, recorded)  # a delete whose jobs could not move stays recorded; the next start finishes it
                    return self._send(200, {"ok": True})
                if action == "query":
                    return self._send(
                        200, store.query(table, body["field"], body["op"], body["value"], body.get("sort"))
                    )
                if action == "delete-where":
                    n = delete_where_and_forget(store, table, body["field"], body["op"], body["value"], notebook, chat_dirs, indexer)
                    if table == "conversations" and scheduler is not None:
                        scheduler.detach_missing_chats(store, ops.keeps_jobs if ops is not None else None)
                    return self._send(200, {"deleted": n})
                if action == "count-messages":
                    if table != "messages":
                        return self._send(400, {"error": "count-messages is only valid on the messages table"})
                    ids = body.get("ids")
                    if not isinstance(ids, list) or not all(isinstance(i, str) for i in ids):
                        return self._send(400, {"error": "ids must be a list of strings"})
                    counts = store.count_messages_bulk(ids)
                    return self._send(200, {"counts": counts})
                return self._send(404, {"error": f"unknown action: {action}"})
            except Conflict as error:
                self._send(409, {"error": f"id already exists: {error}"})
            except ExpectFailed as error:
                self._send(409, {"error": "expected value differs", "index": error.index, "current": error.current})
            except (ValueError, KeyError, json.JSONDecodeError) as error:
                self._send(400, {"error": f"bad request: {error}"})

        def _folders(self, action: str) -> None:
            if self.headers.get("content-type", "").split(";")[0].strip() != "application/json":
                return self._send(415, {"error": "content-type must be application/json"})
            try:
                body = json.loads(self.rfile.read(int(self.headers.get("content-length", 0))) or b"{}")
                if action == "find":
                    return self._send(200, {"folders": find_folders(str(body["text"]))})
                return self._send(
                    200,
                    transfer(str(body["from"]), str(body["to"]), str(body["mode"]), [str(f) for f in body.get("files", [])], body.get("all") is True),
                )
            except (TransferError, ValueError, KeyError, TypeError, OSError, json.JSONDecodeError) as error:
                self._send(400, {"error": str(error)})

        def _chat_folder(self) -> None:
            """A folder of its own for one chat, to work in when nothing else was chosen for it: <chat folder>/work/ (ChatDirs.work; an older chat keeps its folder)."""
            if self.headers.get("content-type", "").split(";")[0].strip() != "application/json":
                return self._send(415, {"error": "content-type must be application/json"})
            if chat_dirs is None:
                return self._send(404, {"error": "not enabled"})
            try:
                body = json.loads(self.rfile.read(int(self.headers.get("content-length", 0))) or b"{}")
                conv_id = str(body["convId"])
                if not SAFE_ID.fullmatch(conv_id):
                    raise ValueError("bad conversation id")
                folder = chat_dirs.work(conv_id)  # work/ for a new chat: its files never mix with the chat's record
            except (ValueError, KeyError, OSError, json.JSONDecodeError) as error:
                return self._send(400, {"error": f"bad request: {error}"})
            self._send(200, {"path": str(folder.resolve())})

        def _shell_jobs(self, method: str, parts: list[str], query: str) -> None:
            """The background-command routes: the page token first, then shell_jobs_routes (every answer is for the conversation in x-conversation-id only)."""
            if self._token_refused():
                return
            conv, params = self.headers.get("x-conversation-id") or "", parse_qs(query)
            first = lambda key: params.get(key, [""])[0]  # noqa: E731
            if method == "GET" and parts == ["api", "shell", "jobs"]:
                return self._send(*shell_jobs_routes.listing(conv))
            if method == "GET" and parts == ["api", "shell", "jobs", "output"]:
                return self._send(*shell_jobs_routes.output(conv, first("id"), first("from")))
            if method == "DELETE" and parts == ["api", "shell", "jobs"]:
                return self._send(*shell_jobs_routes.stop(conv, first("id")))
            if method == "POST" and parts == ["api", "shell", "jobs", "detach"]:
                body = self._json_body()
                if body is None:
                    return
                return self._send(*shell_jobs_routes.detach(conv, body))
            self._send(404, {"error": "not found"})

        def _shell(self, stream: bool = False) -> None:
            """POST /api/shell/run (or /stream, output line by line as it comes): the page token, then the body (bounded) and the conversation header go to shell_routes."""
            if self._token_refused():
                return
            if data_root is None:
                return self._send(404, {"error": "the shell is not enabled"})
            length = self.headers.get("content-length", "0")
            if not length.isdigit() or int(length) > shell_routes.MAX_COMMAND * 4:
                return self._refuse_unread(413, {"error": "That request is too big."}, int(length) if length.isdigit() else 0)
            body = self._json_body()
            if body is None:
                return
            conv_here = self.headers.get("x-conversation-id") or ""
            dirs_here = chat_dirs or ChatDirs.at(data_root)
            # the start folder is the store's own record of this chat's folder (shell_start.py): never a value from the body or a header (C-269)
            start = shell_start.start_folder(conv=conv_here, store=store, dirs=dirs_here, data_dir=data_root, home=guard_home, current=workspace.current() if workspace else None)
            args = {"conv": conv_here, "dirs": dirs_here, "data_dir": data_root, "home": guard_home,
                    "opened": start, "own_mac": access.own_mac(), "margin_ports": access.ports(), "headless": headless_shell, "grants": shell_grants}
            if not stream:
                return self._send(*shell_routes.handle(body, **args))
            ready = shell_routes.handle_stream(body, **args)
            if not isinstance(ready, shell_routes.Prepared):
                return self._send(*ready)
            job = shell_routes.begin_stream(ready, args["conv"])
            if not isinstance(job, Job):
                return self._send(*job)
            self.send_response(200)
            self._cors()
            self.send_header("content-type", "application/x-ndjson")
            self.send_header("cache-control", "no-store")
            self.send_header("connection", "close")  # no content-length: the stream ends when the connection does
            self.end_headers()
            self.close_connection = True
            self.connection.settimeout(shell_routes.SEND_TIMEOUT)  # a write that blocks this long fails (OSError): stream_run then stops the command

            def write(data: bytes) -> None:
                self.wfile.write(data)
                self.wfile.flush()

            def gone() -> bool:
                """The page closed its end (Stop, a reload): readable with nothing to read."""
                try:
                    readable, _, _ = select.select([self.connection], [], [], 0)
                    return bool(readable) and self.connection.recv(1, socket.MSG_PEEK) == b""
                except OSError:
                    return True

            shell_routes.stream_run(job, write, gone)

        def _sandbox(self, action: str) -> None:
            if self.headers.get("content-type", "").split(";")[0].strip() != "application/json":
                return self._send(415, {"error": "content-type must be application/json"})
            if sandbox is None:
                return self._send(404, {"error": "the sandbox is not enabled"})
            try:
                body = json.loads(self.rfile.read(int(self.headers.get("content-length", 0))) or b"{}")
                if action == "run":
                    return self._send(200, sandbox.run(body["command"], int(body.get("timeout", 120)), body.get("background") is True))
                if action == "check":
                    if body.get("job") is None:
                        return self._send(200, sandbox.jobs(int(body.get("limit", 10))))
                    return self._send(200, sandbox.check(int(body["job"]), int(body.get("tail", 40))))
                if action == "reset":
                    sandbox.reset()
                    return self._send(200, {"ok": True})
                if action in ("stop", "start"):
                    sandbox.stop() if action == "stop" else sandbox.start()
                    return self._send(200, {"ok": True, **sandbox.status()})
                return self._send(200, {"mode": sandbox.set_mode(str(body["mode"]))})
            except SandboxError as error:
                return self._send(503, {"error": str(error)})
            except (ValueError, KeyError, TypeError, json.JSONDecodeError) as error:
                return self._send(400, {"error": f"bad request: {error}"})

        def _schedule_get(self, what: str, query: dict[str, list[str]]) -> None:
            if scheduler is None:
                return self._send(404, {"error": "scheduled jobs are not enabled"})
            running = set(scheduler.running())

            def project_name_of(conv: str) -> str | None:
                """The name of the project the chat is in; None for a chat with no workspace or one that is not a project (an implicit workspace)."""
                if chat_dirs is None:
                    return None
                ws = chat_dirs.workspace_of(conv)
                record = Workspaces(chat_dirs).read(ws) if ws is not None else None
                return record.name if record is not None and record.project else None

            if what == "":
                jobs = [
                    {**j, "approved": ok, "nextRun": j.get("nextRun") if ok else None, "running": j["id"] in running, "lastRuns": scheduler.book.runs(j["id"], 3),
                     "parent": j.get("parent"), "parentTitle": parent_title(store, j), "parentProject": parent_project(j, project_name_of)}
                    for j in scheduler.book.list()
                    for ok in [scheduler.is_approved(j)]
                    if not query.get("parent") or j.get("parent") == query["parent"][0]  # ?parent=<chat id>: only the jobs that chat made
                ]
                # `recoverable`: job folders with a usable job.json that have no entry (jobs.json lost); the page offers a rebuild. Counted only
                # when nothing is listed, so a busy list never scans every chat folder.
                lost = scheduler.book.folders.recoverable(set()) if not jobs and scheduler.book.folders is not None else 0
                return self._send(200, {"jobs": jobs, "now": scheduler.clock(), "recoverable": lost})
            if what == "runs":
                try:
                    job_id = query.get("job", [""])[0]
                    scheduler.book.get(job_id)
                    limit = max(1, min(30, int(query.get("limit", ["10"])[0])))
                    if "before" in query or query.get("paged") == ["1"]:  # a page of the history: runs, nextCursor, hasMore
                        return self._send(200, scheduler.book.runs_page(job_id, limit, query.get("before", [None])[0], query.get("full") == ["1"]))
                except (JobError, ValueError) as error:
                    return self._send(400, {"error": str(error)})
                return self._send(200, {"runs": scheduler.book.runs(job_id, limit, query.get("full") == ["1"])})
            self._send(404, {"error": "not found"})

        @staticmethod
        def _scope(query: dict[str, list[str]]) -> bool:
            """scope=name: the chat list's q matches names alone (the default also matches words inside the chats)."""
            scope = query.get("scope", ["all"])[0]
            if scope not in ("all", "name"):
                raise ValueError("scope is all or name")
            return scope == "name"

        def _search_messages(self, query: dict[str, list[str]]) -> None:
            """Ranked words search over every chat (fts.py): q, optional conv (repeat or comma list), from/to (ms), limit, cursor.
            group=chat: one row per chat, its best hit (fts_chats.py, the search dialog); kind=message leaves chat names out. hl=1: mark the matches with \x02 and \x03
            instead of [ and ], so text with brackets is not mistaken for a mark."""
            try:
                def moment(name: str) -> float | None:
                    return float(query[name][0]) if query.get(name, [""])[0] != "" else None

                convs = [c for raw in query.get("conv", []) for c in raw.split(",") if c]
                group = query.get("group", ["message"])[0]
                if group not in ("message", "chat"):
                    raise ValueError("group is message or chat")
                kind = query.get("kind", ["any"])[0]
                if kind not in ("any", "message"):
                    raise ValueError("kind is any or message")
                marks = ("\x02", "\x03") if query.get("hl") == ["1"] else MARKS
                args = (query.get("q", [""])[0], convs, moment("from"), moment("to"), query.get("limit", [None])[0], query.get("cursor", [None])[0], marks)
                scope = None
                if "scope" in query:  # the `search_chats` tool: only the chats of the asking chat's own workspace (owner Q3). A chat the store does not know finds nothing.
                    asker = store.get_many("conversations", [query["scope"][0]])[0]
                    if asker is None:
                        return self._send(200, {"items": [], "nextCursor": None, "hasMore": False})
                    own = asker.get("workspaceId")
                    scope = Scope(own if isinstance(own, str) else None)
                page = store.search_chats(*args, messages_only=kind == "message", scope=scope) if group == "chat" else store.search_messages(*args, scope=scope)
            except ValueError as error:  # a bad number, limit or cursor (BadCursor is a ValueError)
                return self._send(400, {"error": str(error)})
            if hybrid is not None and group == "message" and not args[5] and query.get("hl") != ["1"]:  # the first page only, words only with hl=1 (highlight marks): a cursor, group=chat and everything else stay the word search
                page = hybrid.messages(page, args[0], convs, args[2], args[3], args[4], scope)
            self._send(200, page)

        def _notebook_get(self, query: str) -> None:
            if notebook is None:
                return self._send(404, {"error": "the notebook is not enabled"})
            self._send(*notebook_routes.read(notebook, store, chat_dirs, scheduler, query, hybrid))

        def _notebook_summarize(self) -> None:
            """Up to 3 pages get a summary from the small model, only while the chat model is idle."""
            if self.headers.get("content-type", "").split(";")[0].strip() != "application/json":
                return self._send(415, {"error": "content-type must be application/json"})
            if notebook is None:
                return self._send(404, {"error": "the notebook is not enabled"})
            self._send(*notebook_routes.summarize_pages(notebook, lambda: self.rfile.read(int(self.headers.get("content-length", 0))), model_idle, notebook_summarizer, summary_server, summary_url, lane))

        def _notebook_sync(self) -> None:
            if self.headers.get("content-type", "").split(";")[0].strip() != "application/json":
                return self._send(415, {"error": "content-type must be application/json"})
            if notebook is None:
                return self._send(404, {"error": "the notebook is not enabled"})
            self._send(*notebook_routes.sync(notebook, store, lambda: self.rfile.read(int(self.headers.get("content-length", 0)))))

        def _notebook_rebuild(self) -> None:
            if self.headers.get("content-type", "").split(";")[0].strip() != "application/json":
                return self._send(415, {"error": "content-type must be application/json"})
            if notebook is None:
                return self._send(404, {"error": "the notebook is not enabled"})
            self._send(*notebook_routes.rebuild(notebook, store, self.rfile.read(int(self.headers.get("content-length", 0)))))

        def _web_post(self, action: str) -> None:
            """Read a page or search the web as text (webtools.py); the answer is a plain string, failures included."""
            if self.headers.get("content-type", "").split(";")[0].strip() != "application/json":
                return self._send(415, {"error": "content-type must be application/json"})
            try:
                body = json.loads(self.rfile.read(int(self.headers.get("content-length", 0))) or b"{}")
                if not isinstance(body, dict):
                    raise ValueError("send an object")
                if action == "fetch":
                    return self._send(200, {"content": webtools.fetch(str(body.get("url", "")), int(body.get("maxChars") or CHAT_CLIP), local=lambda: access.own_mac().browser_local)})
                engine_url = prefs.all().get(webtools.SEARCH_URL_PREF, "") if prefs else ""
                return self._send(200, {"content": webtools.search(str(body.get("query", "")), int(body.get("count") or 8), engine_url, brave_key=search_config_routes.brave_key(keychain) or "")})
            except (ValueError, TypeError) as error:
                return self._send(400, {"error": f"bad request: {error}"})

        def _outputs_read(self) -> None:
            """output_read for the chat: a piece of a long tool result that was saved whole (digest.py). It can be private mail text, so it needs the page token."""
            if self._token_refused():
                return
            if self.headers.get("content-type", "").split(";")[0].strip() != "application/json":
                return self._send(415, {"error": "content-type must be application/json"})
            try:
                body = json.loads(self.rfile.read(int(self.headers.get("content-length", 0))) or b"{}")
                if not isinstance(body, dict):
                    raise ValueError("send an object")
                return self._send(200, {"content": output_read(body.get("id"), body.get("offset", 0), body.get("length", READ_DEFAULT))})
            except (ValueError, TypeError) as error:
                return self._send(400, {"error": f"bad request: {error}"})

        def _watcher_info(self) -> None:
            if watcher is None:
                return self._send(404, watcher_routes.NOT_OFFERED)
            self._send(*watcher_routes.info(watcher, instance))

        def _watcher_post(self, action: str) -> None:
            """Turn the login item on or off. It changes what starts at login, so it needs the app page's own token."""
            if watcher is None:
                return self._send(404, watcher_routes.NOT_OFFERED)
            if self._token_refused():
                return
            if self._json_body() is None:
                return
            status, body, after = watcher_routes.change(watcher, action)
            self._send(status, body)  # launchd started this store: stopping its job ends it, so the answer goes first
            if after is not None:
                after()

        def _search_config_post(self) -> None:
            if self._token_refused():
                return
            if self.headers.get("content-type", "").split(";")[0].strip() != "application/json":
                return self._send(415, {"error": "content-type must be application/json"})
            self._send(*search_config_routes.update(prefs, keychain, lambda: self.rfile.read(int(self.headers.get("content-length", 0)))))

        def _prefs_post(self, importing: bool) -> None:
            def after_prefs() -> None:
                access.write_mirror()
                if indexer is not None:
                    indexer.refresh()  # the private chat list and the hybrid switch (hybrid_indexer.py)

            if self.headers.get("content-type", "").split(";")[0].strip() != "application/json":
                return self._send(415, {"error": "content-type must be application/json"})
            self._send(*prefs_routes.change(prefs, lambda: self.rfile.read(int(self.headers.get("content-length", 0))), importing, after_prefs))

        def _tasks_post(self, action: str) -> None:
            if self.headers.get("content-type", "").split(";")[0].strip() != "application/json":
                return self._send(415, {"error": "content-type must be application/json"})
            if scheduler is None or scheduler.tasks is None:
                return self._send(404, {"error": "tasks are not enabled"})
            tasks = scheduler.tasks
            try:
                body = json.loads(self.rfile.read(int(self.headers.get("content-length", 0))) or b"{}")
                who = "person" if body.get("who") == "person" else "assistant"
                if action == "create":
                    return self._send(200, {"task": tasks.create(body.get("title"), body.get("details", ""), who, body.get("source"))})
                task_id = str(body["id"])
                if action == "chat":
                    return self._send(200, open_task_chat(store, tasks, task_id))
                if action == "update":
                    before = tasks.get(task_id)["status"]
                    task = tasks.update(task_id, who, body.get("title"), body.get("details"), body.get("status"), body.get("note"), body.get("comment"))
                    if who == "assistant" and task["status"] == "review" and before != "review" and scheduler.updates is not None:
                        scheduler.updates.add("task", "Tasks", f"Ready for your review: {task['title']}", task["note"], "report", task=task_id)
                    if who == "assistant" and task["status"] == "input" and before != "input" and scheduler.updates is not None:
                        scheduler.updates.add("task", "Tasks", f"Needs your input: {task['title']}", task["note"], "alert", task=task_id)
                    return self._send(200, {"task": task})
                if action == "delete":
                    tasks.delete(task_id, who)
                    return self._send(200, {"ok": True})
                if action == "run":  # have it done in the background: a one-time job, which the person must still approve
                    task = tasks.get(task_id)
                    if task["status"] not in ("todo", "review") or task.get("job"):
                        raise TaskError("this task is already being worked on or is closed")
                    prompt = f"Do this task: {task['title']}\n\n{task['details']}\n\nWhen you are finished, reply with a short report: what you did, what you found or made, and what the person should check." if task["details"] else f"Do this task: {task['title']}\n\nWhen you are finished, reply with a short report: what you did, what you found or made, and what the person should check."
                    job = scheduler.create(task["title"], prompt, "in 30m", "never", task=task_id)
                    tasks.link_job(task_id, job["id"])
                    return self._send(200, {"job": job, "task": tasks.get(task_id)})
                if action == "cancel-run":  # the person did not approve: undo
                    task = tasks.get(task_id)
                    if task.get("job"):
                        try:
                            scheduler.delete(task["job"])
                        except JobError:
                            pass
                    return self._send(200, {"task": tasks.unlink_job(task_id)})
                return self._send(404, {"error": f"unknown action: {action}"})
            except (TaskError, JobError) as error:
                self._send(400, {"error": str(error)})
            except (ValueError, KeyError, TypeError, json.JSONDecodeError) as error:
                self._send(400, {"error": f"bad request: {error}"})

        def _updates_handle(self, update_id: str) -> None:
            """POST /api/updates/<id>/handle: the page token, JSON and a bounded body, then updates_routes.handle."""
            if self._token_refused():
                return
            if self.headers.get("content-type", "").split(";")[0].strip() != "application/json":
                return self._send(415, {"error": "content-type must be application/json"})
            try:
                length = int(self.headers.get("content-length", 0))
            except ValueError:
                length = -1
            if length < 0 or length > updates_routes.MAX_BODY:
                return self._refuse_unread(413, {"error": "That request is too big."}, length)
            self._send(*updates_routes.handle(scheduler.updates if scheduler else None, update_id, self.rfile.read(length)))

        def _updates_post(self, action: str) -> None:
            if self.headers.get("content-type", "").split(";")[0].strip() != "application/json":
                return self._send(415, {"error": "content-type must be application/json"})
            if scheduler is None or scheduler.updates is None:
                return self._send(404, {"error": "updates are not enabled"})
            try:
                body = json.loads(self.rfile.read(int(self.headers.get("content-length", 0))) or b"{}")
                everything = body.get("all") is True
                if action == "read":
                    return self._send(200, {"changed": scheduler.updates.mark(body.get("ids"), read=body.get("read") is not False, everything=everything)})
                if action == "notified":
                    return self._send(200, {"changed": scheduler.updates.mark(body.get("ids"), notified=True, everything=everything)})
                if action == "clear":
                    return self._send(200, {"cleared": scheduler.updates.clear(body.get("ids"), everything)})
                return self._send(404, {"error": f"unknown action: {action}"})
            except (ValueError, KeyError, TypeError, json.JSONDecodeError) as error:
                self._send(400, {"error": f"bad request: {error}"})

        def _tools_suggest(self) -> None:
            if self.headers.get("content-type", "").split(";")[0].strip() != "application/json":
                return self._send(415, {"error": "content-type must be application/json"})
            try:
                body = json.loads(self.rfile.read(int(self.headers.get("content-length", 0))) or b"{}")
            except (ValueError, OverflowError):
                return self._send(400, {"error": "the request was not valid JSON"})
            status, reply = tool_routes.suggest(scheduler.catalog if scheduler else None, body)
            self._send(status, reply)

        def _approver_replace(self, step: str) -> None:
            """Replace the approval key without a signature from the old one (its private half is gone). Only the desktop app's
            main process may ask: a request that carries an Origin header came from a web page, even the app's own, and is refused."""
            if self.headers.get("Origin") is not None or self.headers.get("Sec-Fetch-Site") not in (None, "none"):
                return self._send(403, {"error": "the approval key can only be replaced by the desktop app itself, never from a web page"})
            if self.headers.get("content-type", "").split(";")[0].strip() != "application/json":
                return self._send(415, {"error": "content-type must be application/json"})
            if scheduler is None:
                return self._send(404, {"error": "scheduled jobs are not enabled"})
            try:
                body = json.loads(self.rfile.read(int(self.headers.get("content-length", 0))) or b"{}")
                if not isinstance(body, dict):
                    raise ApprovalError("send a JSON object")
                if step == "challenge":
                    return self._send(200, {"nonce": scheduler.approver.challenge(body.get("public"))})
                return self._send(200, {"public": scheduler.approver.replace(body.get("public"), body.get("nonce"), body.get("proof"))})
            except (ApprovalError, json.JSONDecodeError) as error:
                self._send(400, {"error": str(error)})

        def _catchup_post(self, parts: list[str]) -> None:
            body = self._json_body()
            if body is None:
                return
            self._send(*catchup_routes.post(scheduler, parts, body))

        def _schedule_post(self, action: str) -> None:
            if action == "rebuild" and self._token_refused():  # the token comes first: no content-type check, no body read for a caller without it
                return
            if self.headers.get("content-type", "").split(";")[0].strip() != "application/json":
                return self._send(415, {"error": "content-type must be application/json"})
            if scheduler is None:
                return self._send(404, {"error": "scheduled jobs are not enabled"})
            try:
                length = int(self.headers.get("content-length", 0))
                if action == "rebuild" and not 0 <= length <= REBUILD_MAX_BODY:
                    return self._refuse_unread(413, {"error": "That request is too big."}, length)
                body = json.loads(self.rfile.read(length) or b"{}")
                if action == "create":
                    task_id = body.get("task")
                    if task_id is None:
                        return self._send(200, {"job": scheduler.create(body.get("name"), body.get("prompt"), body.get("schedule"), body.get("report"), access=body.get("access"), legacy=body, tools=body.get("tools"), instances=body.get("instances"), parent=check_parent(store, body.get("parent")))})
                    # a task scheduled to be done later: one run (its report comes back as the task's review note)
                    if scheduler.tasks is None:
                        raise JobError("tasks are not enabled")
                    if not str(body.get("schedule", "")).strip().lower().startswith(("in ", "at ")):
                        raise JobError('a task runs once: give its time as "in 2h" or "at 2026-12-08 09:00"')
                    task = scheduler.tasks.get(str(task_id))
                    if task["status"] not in ("todo", "doing") or task.get("job"):
                        raise JobError("only a task that is to do (and not already scheduled) can be scheduled")
                    job = scheduler.create(body.get("name") or task["title"], body.get("prompt"), body.get("schedule"), "never", task=task["id"])
                    scheduler.tasks.link_job(task["id"], job["id"])
                    return self._send(200, {"job": job})
                if action == "approver":
                    return self._send(200, {"public": scheduler.approver.register(body.get("public"), body.get("signature"))})
                if action == "run-chat":
                    return self._send(200, open_run(store, scheduler.book, body.get("job"), body.get("run")))
                if action == "rebuild":  # restore the jobs that have a folder but no entry in jobs.json (never overwrites; names what it skipped)
                    return self._send(200, scheduler.rebuild(lambda chat: store.get_many("conversations", [chat])[0] is not None))
                job_id = str(body["id"])
                if action == "update":
                    return self._send(200, {"job": scheduler.update(job_id, body.get("name"), body.get("prompt"), body.get("schedule"), body.get("enabled"), body.get("report"), body.get("access"), body, body.get("tools"), body.get("instances"))})
                if action == "approve":
                    return self._send(200, {"job": scheduler.approve(job_id, body.get("fingerprint"), body.get("signature"))})
                if action == "run":
                    return self._send(200, {"job": scheduler.run_now(job_id)})
                if action == "stop":
                    return self._send(200, {"stopped": scheduler.stop(job_id)})
                if action == "delete":
                    scheduler.delete(job_id)
                    return self._send(200, {"ok": True})
                return self._send(404, {"error": f"unknown action: {action}"})
            except NotFound as error:
                self._send(404, {"error": str(error)})
            except (JobError, ApprovalError, TaskError) as error:
                self._send(400, {"error": str(error)})
            except (ValueError, KeyError, TypeError, OverflowError, OSError, json.JSONDecodeError) as error:
                self._send(400, {"error": f"bad request: {error}"})

        def _bridge_next(self, query: dict[str, list[str]]) -> None:
            """The desktop app asks for the next signed-in browser request (waits up to ~25 s). Needs its token."""
            if bridge is None:
                return self._send(404, {"error": "the signed-in browser is not enabled"})
            try:
                wait = max(0.0, min(float(query.get("wait", [str(POLL_SECONDS)])[0]), POLL_SECONDS))
                return self._send(200, {"request": bridge.next(self.headers.get("x-bridge-token"), wait)})
            except BridgeError as error:
                return self._send(403, {"error": str(error)})
            except ValueError as error:
                return self._send(400, {"error": f"bad request: {error}"})

        def _google_post(self, action: str) -> None:
            if action != "exchange" and self._token_refused():
                return
            if self.headers.get("content-type", "").split(";")[0].strip() != "application/json":
                return self._send(415, {"error": "content-type must be application/json"})
            if google is None:
                return self._send(404, {"error": "Google accounts are not enabled"})
            try:
                length = int(self.headers.get("content-length", 0))
                if action == "client":  # the body IS the file Google gave; its checks are in google.set_client
                    if length > MAX_CLIENT_FILE:
                        return self._refuse_unread(400, {"error": "That file is too big to be a Google client file (over 20 KB)."}, length)
                    return self._send(200, google.set_client(self.rfile.read(length).decode("utf-8", "replace")))
                if action == "client-remove":
                    return self._send(200, {"removed": google.remove_client()})
                body = json.loads(self.rfile.read(length) or b"{}")
                if not isinstance(body, dict):
                    raise ValueError("a JSON object is needed")
                if action == "exchange":
                    if bridge is None:
                        return self._send(404, {"error": "the desktop pairing is not enabled"})
                    bridge.check(self.headers.get("x-bridge-token"))
                    return self._send(200, {"account": google.exchange(body.get("code"), body.get("verifier"), body.get("redirect_uri"))})
                if action == "disconnect":
                    return self._send(200, {"disconnected": google.disconnect(body.get("email"))})
                args = body.get("args")
                tool = str(body.get("tool", ""))
                if permissions is not None and action == "tool" and permissions.setting(GOOGLE_SOURCE, tool, "no" if tool in CHANGE_TOOLS else "yes") == BLOCKED:  # a change tool is "changes", not "reads"
                    return self._send(403, {"error": f"'{tool[:60]}' is blocked in Connectors, so the assistant cannot use it. Unblock it there to use it again."})
                conv = body.get("convId")  # the chat the call came from (a change card belongs to it); a job never goes through this route
                text = google.run_tool(tool, args if isinstance(args, dict) else {}, conversation=conv if isinstance(conv, str) and SAFE_ID.fullmatch(conv) else None)
                return self._send(200, {"text": text})
            except BridgeError as error:
                return self._send(403, {"error": str(error)})
            except GoogleError as error:
                return self._send(400, {"error": str(error), "reconnect": error.reconnect})
            except (ValueError, TypeError, AttributeError, KeyError, json.JSONDecodeError) as error:
                return self._send(400, {"error": f"bad request: {error}"})
            except KeychainError as error:
                return self._send(500, {"error": str(error)})

        def _bridge_post(self, action: str) -> None:
            if self.headers.get("content-type", "").split(";")[0].strip() != "application/json":
                return self._send(415, {"error": "content-type must be application/json"})
            if bridge is None:
                return self._send(404, {"error": "the signed-in browser is not enabled"})
            try:
                body = json.loads(self.rfile.read(int(self.headers.get("content-length", 0))) or b"{}")
                if action == "hello":
                    bridge.hello(body.get("token"))
                else:
                    bridge.result(body.get("token"), body.get("id"), body.get("reply"))
                return self._send(200, {"ok": True})
            except BridgeError as error:
                return self._send(403 if "token" in str(error) else 400, {"error": str(error)})
            except (ValueError, TypeError, AttributeError, json.JSONDecodeError) as error:
                return self._send(400, {"error": f"bad request: {error}"})

        def _headless(self) -> None:
            if self.headers.get("content-type", "").split(";")[0].strip() != "application/json":
                return self._send(415, {"error": "content-type must be application/json"})
            if headless is None:
                return self._send(404, {"error": "the headless browser is not enabled"})
            try:
                body = json.loads(self.rfile.read(int(self.headers.get("content-length", 0))) or b"{}")
                if "private" in body:  # a scheduled run's private browser is reachable only from inside the store
                    return self._send(400, {"error": "private is not allowed here"})
                return self._send(200, headless.run(body))
            except SandboxError as error:
                return self._send(503, {"error": str(error)})
            except (ValueError, KeyError, TypeError, json.JSONDecodeError) as error:
                return self._send(400, {"error": f"bad request: {error}"})

        def _log_event(self) -> None:
            if self.headers.get("content-type", "").split(";")[0].strip() != "application/json":
                return self._send(415, {"error": "content-type must be application/json"})
            if log_dir is None:
                return self._send(404, {"error": "not enabled"})
            try:
                body = json.loads(self.rfile.read(int(self.headers.get("content-length", 0))) or b"{}")
                event = runlog.append(log_dir, body["kind"], body.get("convId"), body.get("data"))
            except (ValueError, KeyError, json.JSONDecodeError) as error:
                return self._send(400, {"error": f"bad request: {error}"})
            self._send(200, {"ok": True, "t": event["t"]})

        def _choose_summarizer(self) -> None:
            if self.headers.get("content-type", "").split(";")[0].strip() != "application/json":
                return self._send(415, {"error": "content-type must be application/json"})
            if providers is None:
                return self._send(404, {"error": "not enabled"})
            try:
                body = json.loads(self.rfile.read(int(self.headers.get("content-length", 0))) or b"{}")
                providers.choose(str(body["provider"]), str(body.get("model") or ""), body.get("allowExternal") is True)
            except (ValueError, KeyError, json.JSONDecodeError) as error:
                return self._send(400, {"error": f"bad request: {error}"})
            self._send(200, providers.describe())

        def _memory_get(self, query_string: str) -> None:
            """The notes for one chat (`?conv=`): me/, that chat's own workspace (a project only) and its folder, plus the description of the folders attached to that workspace; nothing of any other chat or workspace. Without `conv`, me/ only.
            `window` is the model's window in tokens (32k when missing).
            A GET that WRITES: it moves that chat's old folders (first open), copies the old notes into me/ and refreshes ME.md/CHAT.md."""
            if chat_dirs is None:
                return self._send(200, {"text": "", "files": [], "parts": [], "episodesDir": None, "memoryDir": None, "chatDir": None, "dataDir": None, "workspaceDir": None, "workspaceId": None, "project": False, "folderText": "", "folders": [], "folderList": [], "allowed": [], "aliases": []})
            query = parse_qs(query_string)
            conv = query.get("conv", [None])[0]
            window = query.get("window", [""])[0]  # the model's window in tokens: the notes may use NOTES_SHARE of it (limits.py)
            try:
                text, pieces = load_memory_parts(chat_dirs, conv, int(window) if window.isdigit() else None)
                write_indexes(chat_dirs, conv)
                chat_folder = chat_dirs.chat(conv) if conv is not None else None
                episodes = str(chat_dirs.episodes(conv)) if conv is not None else None  # the first time a chat is opened, its old folders move
                place = placement(chat_dirs, conv)
                if place.project and place.directory is not None:
                    ensure_notes(place.directory)  # a project's notes.md exists from the template as soon as one of its chats is opened (never over a file that is there)
                found = store.get_many("conversations", [conv]) if conv is not None else []
                cwd = found[0].get("cwd") if found and found[0] is not None else None
                # the folders attached to THIS chat's workspace (and the chat's own `cwd`), described: the only folder text a request carries
                own_cwd = cwd if isinstance(cwd, str) else None
                if conv is not None and chat_dirs.is_unplaced(conv):  # stored before workspaces: its own folder's description and old NOTES.md, as before (never the app-wide folder)
                    folder_text, folder_parts = legacy_folder(chat_dirs, own_cwd, notes_dir, guard_home)
                    folder_list: list[dict[str, object]] = []
                else:
                    start = query.get("start", [None])[0]
                    folder_text, folder_parts = folders_for_chat(chat_dirs, ops, conv, own_cwd, guard_home, start)
                    folder_list = folder_list_of(chat_dirs, conv, own_cwd, guard_home, start)
            except BadChatId:
                return self._send(400, {"error": "bad conversation id"})
            used = [f"{p['scope']}/{p['file']}" for p in pieces if p["scope"] != "frame"]
            self._send(200, {"text": text, "files": used, "parts": pieces, "episodesDir": episodes, "memoryDir": str(chat_dirs.me),
                             "chatDir": str(chat_folder) if chat_folder else None, "dataDir": str(chat_dirs.root),
                             "workspaceDir": str(place.directory) if place.directory else None, "workspaceId": place.ws, "project": place.project,
                             "folderText": folder_text, "folders": folder_parts, "folderList": folder_list,
                             # what the page's pre-check of a tool call may let through inside the data folder: the list the guard uses (guardscope.py; for a chat with no workspace the guard adds the opened folder's old notes)
                             "allowed": [str(p) for p in private_allowed(conv, own_cwd)] if conv is not None and data_root is not None else [str(chat_dirs.me)],
                             "aliases": [str(p) for p in data_aliases(chat_dirs.root)]})

        def _memory_me_note(self) -> None:
            """POST {key, text, base}: the Memory page's one editor (me/rules.md, me/progress.md; memory_page.py)."""
            if self._token_refused():
                return
            if self.headers.get("content-type", "").split(";")[0].strip() != "application/json":
                return self._send(415, {"error": "content-type must be application/json"})
            try:
                length = int(self.headers.get("content-length", 0))
            except ValueError:
                length = -1
            if length < 0 or length > memory_page_routes.MAX_BODY:
                return self._refuse_unread(413, {"error": "That note is too big."}, length)
            self._send(*memory_page_routes.save_me_note(chat_dirs, self.rfile.read(length)))

        def _memory_learned(self, action: str) -> None:
            """POST {run} (undo) or {run, proposal, answer} (answer): the consolidation's changes to me/notes.md. Needs the page token (me_consolidate_routes.py)."""
            self._ui_post(me_consolidate_routes.MAX_BODY, lambda raw: me_consolidate_routes.post(chat_dirs, action, raw, chat_names))

        def _workspaces_post(self, action: str) -> None:
            """POST /api/workspaces/<action>: make, move, delete, attach (workspace_ops.py). Needs the page token."""
            self._ui_post(workspace_routes.MAX_BODY, lambda raw: workspace_routes.post(ops, action, raw))

        def _ui_post(self, limit: int, route) -> None:
            """The checks these JSON posts share: the page token, JSON, a bounded body; then route(raw) -> the reply."""
            if self._token_refused():
                return
            if self.headers.get("content-type", "").split(";")[0].strip() != "application/json":
                return self._send(415, {"error": "content-type must be application/json"})
            try:
                length = int(self.headers.get("content-length", 0))
            except ValueError:
                length = -1
            if length < 0 or length > limit:
                return self._refuse_unread(413, {"error": "That request is too big."}, length)
            self._send(*route(self.rfile.read(length)))

        def _board_put(self, parts: list[str]) -> None:
            """PUT /api/chats/<chat>/board (the scene) and .../board/export/<kind> (a picture of it): the whiteboard file (board.py). Needs the page token; the body is bounded and read whole."""
            if self._token_refused():
                return
            export = len(parts) == 6
            if not export and self.headers.get("content-type", "").split(";")[0].strip() != "application/json":
                return self._send(415, {"error": "content-type must be application/json"})
            try:
                length = int(self.headers.get("content-length", 0))
            except ValueError:
                length = -1
            if length < 0 or length > board_routes.max_body(parts):
                return self._refuse_unread(413, {"error": "That is too big to save."}, length)
            self._send(*board_routes.put(boards, parts, self.rfile.read(length), urlparse(self.path).query))

        def _pins_post(self, action: str) -> None:
            """POST /api/pins/{add,remove,undo,copy}: how pins are added and removed (pins.py). Needs the page token."""
            self._pins_body(lambda store, raw: pins_routes.post(store, action, raw, auto_pins), pins_routes.max_body(action))

        def _pins_body(self, route, limit: int = pins_routes.MAX_BODY) -> None:
            """The checks every pins write shares: the page token, JSON, a bounded body."""
            if self._token_refused():
                return
            if self.headers.get("content-type", "").split(";")[0].strip() != "application/json":
                return self._send(415, {"error": "content-type must be application/json"})
            try:
                length = int(self.headers.get("content-length", 0))
            except ValueError:
                length = -1
            if length < 0 or length > limit:
                return self._refuse_unread(413, {"error": "That pin is too big."}, length)
            self._send(*route(pin_store, self.rfile.read(length)))

        def _memory_backfill(self) -> None:
            """A node for every compaction that has none (no model), then the model pass in the background. Safe to repeat."""
            body = self._json_body()
            if body is not None:
                self._send(*tree_routes.backfill(chat_dirs, upgrader, body))

        def _memory_migrate(self) -> None:
            """Move one chat's old folders into its chat folder (also done by the first open). Safe to repeat."""
            body = self._json_body()
            if body is None:
                return
            if chat_dirs is None:
                return self._send(404, {"error": "not enabled"})
            try:
                moved = chat_dirs.migrate_chat(body.get("conv"))
            except BadChatId:
                return self._send(400, {"error": "bad conversation id"})
            self._send(200, {"moved": moved})

        def _episode_notes(self, query_string: str) -> None:
            self._send(*episode_routes.notes(chat_dirs, query_string))

        def _merge_status(self, query_string: str) -> None:
            self._send(*episode_routes.merge_status(consolidator, query_string))

        def _consolidate(self) -> None:
            if self.headers.get("content-type", "").split(";")[0].strip() != "application/json":
                return self._send(415, {"error": "content-type must be application/json"})
            self._send(*episode_routes.consolidate(consolidator, chat_dirs, lambda: self.rfile.read(int(self.headers.get("content-length", 0)))))

        def _save_episode(self) -> None:
            if self.headers.get("content-type", "").split(";")[0].strip() != "application/json":
                return self._send(415, {"error": "content-type must be application/json"})
            self._send(*episode_routes.save(chat_dirs, prefs, upgrader, lambda: self.rfile.read(int(self.headers.get("content-length", 0)))))

        def _json_body(self) -> dict | None:
            """The request's JSON object, or None after answering with the reason it is not one."""
            if self.headers.get("content-type", "").split(";")[0].strip() != "application/json":
                self._send(415, {"error": "content-type must be application/json"})
                return None
            try:
                body = json.loads(self.rfile.read(int(self.headers.get("content-length", 0))) or b"{}")
            except ValueError:
                body = None
            if not isinstance(body, dict):
                self._send(400, {"error": "send a JSON object"})
                return None
            return body

        def _folders_status(self) -> None:
            """POST {paths: [..]} -> {statuses: {path: ok|missing|notfolder|unreadable}} (folderstate.py)"""
            body = self._json_body()
            if body is None:
                return
            paths = body.get("paths")
            if not isinstance(paths, list) or len(paths) > 50 or not all(isinstance(p, str) for p in paths):
                return self._send(400, {"error": "paths is a list of up to 50 folder paths"})
            self._send(200, {"statuses": {p: folder_status(p) for p in paths}})

        def _folder_guard(self, action: str) -> None:
            """check: may this tool call run? allow: attach a folder the person said "always allow" for to the chat's workspace (folders.json)."""
            if action == "allow" and self._token_refused():  # only a click on the permission card may add a grant
                return
            body = self._json_body()
            if body is None:
                return
            if data_root is None:
                return self._send(404, {"error": "the folder guard is not enabled"})
            folder = body.get("folder")
            dirs_here = chat_dirs or ChatDirs.at(data_root)
            if folder is None and action == "check":  # no folder opened: the chat's own work folder, named here by the store and not by the page (C-444)
                folder_id = body.get("convId")
                if not isinstance(folder_id, str) or not SAFE_ID.fullmatch(folder_id):
                    return self._send(400, {"error": "send convId, tool and args"})
                try:
                    folder = str(dirs_here.work(folder_id).resolve())
                except (ValueError, OSError):
                    return self._send(400, {"error": "this chat has no work folder"})
            if not isinstance(folder, str) or not folder.startswith("/"):
                return self._send(400, {"error": "folder is the opened folder's full path"})
            if action == "allow":
                directory, conv_id = body.get("dir"), body.get("convId")
                try:
                    if not isinstance(directory, str) or not directory.startswith("/"):
                        raise ValueError("dir is the full path of the folder to allow")
                    ws = dirs_here.workspace_of(conv_id) if isinstance(conv_id, str) and SAFE_ID.fullmatch(conv_id) else None
                    if ws is not None:  # "always allow for this project": the folder is attached to the chat's workspace at that level (folders.json)
                        Workspaces(dirs_here, guard_home).attach(ws, directory, "always")
                    elif isinstance(conv_id, str) and not dirs_here.is_unplaced(conv_id):
                        raise ValueError("this chat belongs to a scheduled job and has no project to attach a folder to")
                    elif folder_access is not None:  # a chat with no workspace yet keeps the old per-opened-folder list in the settings
                        folder_access.allow(Path(folder), Path(directory))
                    else:
                        return self._send(404, {"error": "settings are not kept here"})
                except ValueError as error:  # WorkspaceError is a ValueError
                    return self._send(400, {"error": str(error)})
                return self._send(200, {"ok": True})
            conv_id, tool, args = body.get("convId"), body.get("tool"), body.get("args")
            if not isinstance(conv_id, str) or not SAFE_ID.fullmatch(conv_id) or not isinstance(tool, str) or not isinstance(args, dict):
                return self._send(400, {"error": "send convId, tool and args"})

            def parent_of(job_id: str) -> str | None:  # from jobs.json, which only the store writes: never from a file the model can edit
                try:
                    return scheduler.book.get(job_id).get("parent") if scheduler is not None else None
                except JobError:
                    return None

            roots = GuardRoots(data_dir=data_root, allowed_private=private_allowed(conv_id, folder), refuse=make_refuse(dirs_here, parent_of, conv_id), legacy=(chat_dirs.legacy_roots() if chat_dirs else []))
            # what the person set to "always allow" for this chat's workspace (folders.json); a chat with no workspace yet uses the old list in the settings
            granted = attached_always(dirs_here, conv_id, data_root, guard_home) if dirs_here.workspace_of(conv_id) is not None else ([] if not dirs_here.is_unplaced(conv_id) else folder_access.granted(Path(folder)) if folder_access else [])
            if headless_shell and is_poisoned(Path(folder)):
                return self._send(409, {"error": shell_routes.EARLIER})
            answer = guard_check(tool, args, folder=Path(folder), home=guard_home, roots=roots, granted=granted)
            if answer["verdict"] == "blocked" and tool in WRITE_TOOLS and (why := history_reason(answer["blocked"])):
                answer = {**answer, "reason": why}
            if answer["verdict"] == "allow":  # a write to a work file: keep what it holds now first; if that fails the write does not happen (version_hook.py)
                call_id = body.get("toolCallId")
                refused = keep_before_write(dirs_here, tool, args, Path(folder), guard_home, call_id if isinstance(call_id, str) else "")
                if refused is not None:
                    answer = {"verdict": "blocked", "paths": [], "blocked": [refused[0]], "canRemember": False, "reason": refused[1]}
            self._send(200, {**answer, "folder": folder, "folderStatus": folder_status(folder)})  # a folder that went away is told apart from a refusal

        def _set_workspace(self) -> None:
            if self._token_refused():  # the opened folder decides where the shell starts and what it may write (C-265)
                return
            if self.headers.get("content-type", "").split(";")[0].strip() != "application/json":
                return self._send(415, {"error": "content-type must be application/json"})
            if workspace is None:
                return self._send(404, {"error": "workspace is not enabled"})
            try:
                body = json.loads(self.rfile.read(int(self.headers.get("content-length", 0))) or b"{}")
                if body.get("path") is None:
                    workspace.clear()
                    return self._send(200, {"path": None})
                if headless_shell and workspace.current() is not None:  # one folder per run: a headless caller must clear before it opens another
                    return self._send(409, {"error": "a folder is already open: clear it before opening another"})
                chosen = workspace.set(str(body["path"]))
                return self._send(200, {"path": chosen})
            except (ValueError, json.JSONDecodeError) as error:
                self._send(400, {"error": f"bad request: {error}"})

        def _safely(self, run: Callable[[], None]) -> None:
            """A handler that throws answers a JSON error (500) instead of dropping the connection: a caller that gets no answer must treat it as "no", and the page does
            (a write is never let through on silence), but a plain answer is kinder than a reset."""
            try:
                run()
            except (BrokenPipeError, ConnectionResetError):
                raise
            except Exception as error:  # noqa: BLE001
                sys.stderr.write(f"store: {self.command} {self.path} failed: {type(error).__name__}\n")
                try:
                    self._send(500, {"error": "the store hit an unexpected problem"})
                except OSError:
                    pass

        def do_GET(self) -> None:
            self._guarded(self._do_GET)

        def _read_channel_refused(self) -> bool:
            """A request marked x-margin-access: read may only read (read_channel.py): answers and returns True when refused."""
            verdict = read_channel.check(self.headers, self.command, urlparse(self.path).path.strip("/").split("/"))
            if verdict is None:
                return False
            sys.stderr.write(f"store: read channel refused {self.command} {urlparse(self.path).path}\n")
            try:
                length = int(self.headers.get("content-length") or 0)
            except ValueError:
                length = 0  # a bad length is still refused with the plain answer
            self._refuse_unread(verdict[0], verdict[1], length)
            return True

        def _guarded(self, run: Callable[[], None]) -> None:
            """The read-channel check first, then the handler, both inside the error handling (_safely)."""
            self._safely(lambda: None if self._read_channel_refused() else run())

        def do_POST(self) -> None:
            self._guarded(self._do_POST)

        def do_PUT(self) -> None:
            self._guarded(self._do_PUT)

        def do_DELETE(self) -> None:
            self._guarded(self._do_DELETE)

        def log_message(self, format: str, *args: object) -> None:
            pass

    return StoreHTTPServer(("127.0.0.1", port), Handler)


def import_command(argv: list[str]) -> None:
    """chatstore import FILE [--db PATH]: load a UI export (.zip or .jsonl) into the database."""
    from .importer import import_file

    parser = argparse.ArgumentParser(prog="chatstore import")
    parser.add_argument("file")
    parser.add_argument("--db", default=str(data_dir() / "chats.db"))
    args = parser.parse_args(argv)
    Path(args.db).parent.mkdir(parents=True, exist_ok=True)
    store = Store(args.db)
    store.bind_rules(ConversationRules(store, Workspaces(ChatDirs.at(Path(args.db).parent))))  # an imported chat gets its workspace like any other
    result = import_file(store, Path(args.file))
    store.close()
    print(f"imported {result.imported} conversations ({result.messages} messages), skipped {result.skipped} already there")


def main() -> None:
    if len(sys.argv) > 1 and sys.argv[1] == "import":
        return import_command(sys.argv[2:])
    parser = argparse.ArgumentParser(prog="chatstore")
    parser.add_argument("--port", type=int, default=8124)
    parser.add_argument("--db", default=str(data_dir() / "chats.db"))
    parser.add_argument("--summary-url", default=None, help="a llama-server that writes compaction summaries, e.g. http://127.0.0.1:8125")
    parser.add_argument("--summary-model", default=None, help="a GGUF file: loaded when a summary is needed, unloaded when idle")
    parser.add_argument("--llama-server", default=str(Path.home() / ".local/share/llama.cpp/bin/llama-server"))
    parser.add_argument("--summary-idle", type=float, default=120, help="seconds to keep the summary model after its last use")
    add_embedding_arguments(parser)  # --embedding-model, --embedding-url, --embedding-idle (hybrid_args.py)
    places = ChatDirs.at(data_dir())  # every default folder is named by the one path module
    parser.add_argument("--chats-dir", default=str(places.chats), help="where chat folders were before workspaces (workspaces/<ws>/chats/<chat> now; the data folder is the parent of this one)")
    parser.add_argument("--me-dir", default=None, help="what the model knows about the person (default: me/ beside the chats folder)")
    parser.add_argument("--build-id", default=None, help="report this build id instead of the source hash (tests)")
    parser.add_argument("--no-sandbox", action="store_true", help="do not offer the sandbox machine")
    parser.add_argument("--agent-url", default="http://127.0.0.1:8123", help="the chat model's llama-server, used by scheduled jobs")
    parser.add_argument("--no-schedule", action="store_true", help="do not offer scheduled jobs")
    parser.add_argument("--schedule-dir", default=str(places.schedule))
    parser.add_argument("--notebook-dir", default=str(places.legacy_notebooks), help="where notebooks were before memory v2; a chat's folder is moved into chats/<chat>/notebook the first time it is opened")
    parser.add_argument("--prefs-file", default=str(data_dir() / "prefs.json"), help="the app's settings")
    parser.add_argument("--traces-url", default="http://127.0.0.1:6026", help="Phoenix, the trace viewer: spans are sent while it answers here; empty turns tracing off")
    parser.add_argument("--log-dir", default=str(places.logs))
    parser.add_argument("--notes-dir", default=str(places.workspaces))
    parser.add_argument("--episodes-dir", default=str(places.legacy_episodes), help="where episodes were before memory v2 (moved into chats/<chat>/episodes the first time a chat is opened)")
    parser.add_argument("--summarizer-file", default=str(data_dir() / "summarizer.json"))
    parser.add_argument("--workspace-file", default=str(data_dir() / "workspace.json"))
    parser.add_argument("--memory-dir", default=str(data_dir() / "memory"), help="where rules.md and progress.md were before memory v2 (copied into me/ once; kept as a backup)")
    parser.add_argument("--no-background-jobs", action="store_true", default=os.environ.get("MARGIN_BACKGROUND_JOBS", "").strip().lower() == "off",
                        help="skip page summaries, tree-node upgrades and the pin observer: none waits for an idle model or calls one; code-rule pins still work. The scheduler (Learn from my chats, Catch me up, approved agent jobs) and the model health probe are not covered: --no-schedule turns the scheduler off (env: MARGIN_BACKGROUND_JOBS=off)")
    parser.add_argument("--headless-shell", action="store_true", help="the fenced shell for an unattended caller (margin-cli): no network, no reads of the real home, an environment allowlist, the own-Mac switches ignored (fence_headless.py)")
    parser.add_argument("--shell-grant", action="append", default=[], metavar="LIST", help="with --headless-shell: open the shell on purpose, comma separated, repeatable: network, home-read, own-mac, git, all, path:DIR, path-write:DIR (fence_grants.py). Only this process argument can add a grant")
    parser.add_argument(
        "--allow-origin",
        action="append",
        default=None,
        help="browser origin allowed to call the API (repeatable); default is the UI on :8123",
    )
    args = parser.parse_args()
    if not args.allow_origin:
        args.allow_origin = ["http://127.0.0.1:8123", "http://localhost:8123"]
    try:
        shell_grants = parse_shell_grants(args.shell_grant, args.headless_shell, os.environ.get("MARGIN_HEADLESS_EXTRA_HOME"))
    except GrantError as error:
        print(f"chatstore: {error}", file=sys.stderr)
        sys.exit(2)
    Path(args.db).parent.mkdir(parents=True, exist_ok=True)
    try:
        lock = acquire_lock(Path(args.db).parent)  # one store per data folder, whoever started it (instance.py)
    except AlreadyRunning as error:
        print(f"chatstore: {error}", file=sys.stderr)
        sys.exit(0)
    if migration_half_done(Path(args.db).parent):  # exit 0: the watcher must not restart it in a loop
        print("chatstore: a workspaces migration was started and not finished: run `python -m chatstore.workspaces_migrate --data-dir <folder> --apply` to finish it, --rollback to undo it, or --abandon if its plan.<id>.json is lost (sets the journal aside, moves nothing). Nothing was changed.", file=sys.stderr)
        sys.exit(0)
    Path(args.log_dir).mkdir(parents=True, exist_ok=True)  # the summary model's log is written there from its first start
    build = args.build_id or source_build_id(Path(__file__).parent)
    instance = Instance(Path(args.db).parent, build, boot_time=boot_time())
    started = instance.record_start()
    print(f"chatstore: start recorded ({started['reason']})", file=sys.stderr)
    prefs_book = Prefs(Path(args.prefs_file))
    own_ports = frozenset({8123, 8124, args.port, urlparse(args.agent_url).port or 0})  # an outside tool server can never be pointed at Margin itself
    access = LocalAccess(prefs_book, Path(args.db).parent, (*own_ports, urlparse(args.traces_url).port or 0))  # "This is my own Mac": the switches and Margin's own ports, the summary model's random one included (local_access.py)
    on_demand = (
        OnDemandServer(
            args.llama_server,
            args.summary_model,
            args.summary_idle,
            log_path=Path(args.log_dir) / "summary-model.log",
            pid_path=Path(args.db).parent / "summary-model.pid",
            on_port=lambda port: access.add_port(port),
        )
        if args.summary_model
        else None
    )
    sandbox = None if args.no_sandbox else Sandbox(data_dir() / "sandbox")
    headless = None if sandbox is None else HeadlessBrowser(sandbox, local_dir=Path(args.db).parent / "local-access")  # its own proxy may reach local addresses while the switch is on (browser_proxy.py)
    if sandbox is not None:
        import threading
        import time

        def stop_when_idle() -> None:
            while True:
                time.sleep(60)
                try:
                    headless.stop_idle(1800)  # the browser first: it needs the proxy the sandbox's stop would also stop
                    sandbox.stop_idle(1800)  # nobody used it for 30 minutes: stop it (it is not removed)
                except Exception:  # noqa: BLE001  never let housekeeping kill the store
                    pass

        threading.Thread(target=stop_when_idle, daemon=True).start()
    traces.configure(args.traces_url)
    chats_root = Path(args.chats_dir)
    dirs = ChatDirs(chats_root, Path(args.me_dir) if args.me_dir else chats_root.parent / "me", chats_root.parent / "index",
                    Path(args.notebook_dir), Path(args.episodes_dir), Path(args.memory_dir))  # the last three are where things were before memory v2 (chatdirs.py moves them)
    dirs.ensure_me()
    chat_store = Store(args.db)
    job_parent: list[Callable[[str], str | None]] = []  # filled when the schedule is on: the chat a job was made in (a run chat is placed by it)
    spaces = Workspaces(dirs)
    rules = ConversationRules(chat_store, spaces, parent_of=lambda job: job_parent[0](job) if job_parent else None)
    chat_store.bind_rules(rules)
    dirs.bind_workspaces(rules.workspace_of)  # a chat's folder is found through its conversation's workspaceId
    pool = OutputStore(dirs.outputs())  # saved whole results of long tool calls (digest.py)
    pool.archive_globs = dirs.output_globs()  # the copies a ledger line points at (ledger.py) outlive the pool's cleanup
    configure_outputs(pool)
    gate = ModelGate(args.agent_url)  # one gate in front of the chat model for every background caller
    sourcelog.configure(Path(args.log_dir))  # the sandbox, scheduler, browser, tools, summaries and updates write their own logs here (sourcelog.py)
    models_routes.refresh(Path(args.db).parent)  # an install from before models.json keeps its drafter, and the running model is recorded (models_migrate.py)
    scheduler = None
    lane = SmallLane()  # shared by the page's summaries and the scheduled consolidation: the small model does one job at a time (small_lane.py)
    providers = Providers(Path(args.summarizer_file), dirs.claude_run(), local_available=bool(args.summary_model or args.summary_url))  # the summary-writer choice: read by the tree, the pins and the consolidation
    bridge = SignedInBrowser()
    google = GoogleAccounts()  # tokens in the macOS Keychain (memory only where there is no `security`)
    permissions = ConnectorPermissions(Path(args.prefs_file).parent / "connector-permissions.json")
    changes = ChangeBook({"google": google.sheets_write}, lambda connector, tool: permissions.setting(connector, tool, "no"))  # prepared changes wait here for the desktop app's signed approval (changes.py)
    google.sheets_write.book = changes
    if not args.no_schedule:
        from .agent_run import AgentRunner
        from .schedule import JobBook

        from .updates import Updates

        home = Path(args.schedule_dir)
        from .tasks import TaskBook

        from .connectors import default_registry

        connectors = default_registry(sandbox=sandbox, headless=headless, signed_in=bridge, google=google)  # the one place that wires services to connectors
        for connector in connectors.all():  # what a connector says about its own permissions (which tools only read, whether it starts strict)
            permissions.declare(connector.id, connector.permission_reads, connector.strict_default, connector.permission_own, connector.permission_no_allow, connector.permission_everything, connector.permission_allow)
        from .privacy import ToolPrivacy, configure
        from .toolsources import BuiltInSources, ToolCatalog
        from .toolsources.mcp import McpSources

        configure(ToolPrivacy.from_registry(connectors))  # what counts as private data comes from this registry, for the notebook, episodes and traces
        catalog = ToolCatalog([BuiltInSources(connectors), McpSources(prefs_book.all, own_ports)], permissions=permissions)
        from .catchup import CATCHUP_KIND, CatchupTools

        catchup_tools = CatchupTools()  # the built-in 'Catch me up' job's own tools, given to that job only
        job_book = JobBook(home, connectors, JobFolders(dirs))  # every job keeps a folder that describes itself (jobfolders.py)
        dirs.bind_jobs(lambda job_id: job_book.get(job_id).get("parent"))  # so a run chat's folder can be named inside its job
        job_parent.append(lambda job_id: job_book.get(job_id).get("parent"))
        chats_db = Store(args.db)
        try:
            migrate(job_book, chats_db)  # one time, safe to repeat: nest each job in its chat (or me/jobs) and move its run files, hashes checked
        except (OSError, ValueError) as error:  # the old layout keeps working (runs_path reads it), so a failed move must never stop the store
            sourcelog.write("scheduler", "jobs.migrate_failed", error=type(error).__name__)
        finally:
            chats_db.close()
        from .me_consolidate import MeConsolidation, chat_allowed
        from .me_owner import owner_words, pin_texts
        from .me_job import LEARN_LABEL, RoutingRunner, wire_idle

        owner_said = owner_words(lambda conv: chat_store.query("messages", "convId", "eq", conv), pin_texts(dirs))
        consolidation = MeConsolidation(dirs, lambda cutoff: chat_store.query("conversations", "lastModified", "gte", cutoff), lane.when_free(gate.is_free),
                                        lambda: make_writer(providers, local_of(on_demand, args.summary_url, lane, label=LEARN_LABEL)), providers, chat_allowed(prefs_book.all), owner_said)  # the built-in "Learn from my chats" job (me_job.py)
        scheduler = Scheduler(job_book, RoutingRunner(AgentRunner(args.agent_url, connectors=connectors, catalog=catalog, gate=gate, system_tools={CATCHUP_KIND: catchup_tools}), consolidation),
                              Updates(home / "updates.json", fallback=fallback_for(home, send_notification)), tasks=TaskBook(home / "tasks.json"), catalog=catalog)
        catchup_tools.bind(scheduler)
        scheduler.model_state = lambda: gate.health.check()["state"]
        wire_idle(scheduler, gate, lane)  # "when idle" jobs (Learn from my chats) start when the model is idle and stop when the person types
        scheduler.start()
    server_watcher = Launchd(log_dir=Path(args.log_dir), env={**{k: os.environ[k] for k in ("MARGIN_DATA_DIR",) if k in os.environ}, **({"STORE_PORT": str(args.port)} if args.port != 8124 else {})})
    activity = ModelActivity(args.agent_url, path=Path(args.log_dir) / "model-activity.log")
    activity.start()
    waits = ModelWaits(Path(args.log_dir) / "llama-server.log", path=Path(args.log_dir) / "model-waits.log", first=FirstWords(path=Path(args.log_dir) / "model-first-word.log"))
    waits.start()
    notebook = Notebook(dirs, prefs_book, keep_private=lambda: prefs_book.all().get(KEEP_MAIL_PREF) != "0", known=chat_store.knows)
    embedding_folder = (Path(args.db).parent / "server.env", Path(args.db).parent / "models-embedding")  # the same file and folder the DownloadManager uses (data_root below)
    embedding = embedding_setup(args.embedding_model, args.embedding_url, args.embedding_idle, args.llama_server, Path(args.log_dir), Path(args.db).parent, on_port=lambda port: access.add_port(port),
                                locate=hybrid_manage.model_file_path(*embedding_folder), own_ports=own_ports)
    indexer = HybridIndexer(  # the model file is checked against its sha256 first: a file that is not the expected one turns hybrid search off for this run (hybrid_args.py)
        chat_store, notebook.index_file, prefs_book.snapshot, embedding.make_embedder, embedding.current_stamp, gate.is_free, env=embedding.env(os.environ),
        model_file=hybrid_manage.model_file_check(*embedding_folder, given=Path(args.embedding_model) if args.embedding_model else None), reason=lambda: embedding.reason,
    )
    indexer.start()  # does nothing unless hybrid search is switched on (MARGIN_SEARCH, or the Margin.hybridSearch setting)
    server = make_server(
        chat_store, args.port, set(args.allow_origin), dirs, args.summary_url, on_demand,
        Path(args.workspace_file),
        Consolidator(dirs),
        providers,
        Path(args.notes_dir),
        Path(args.log_dir),
        sandbox,
        headless,
        scheduler,
        prefs_book,
        notebook,
        activity,
        waits,
        bridge,
        google,
        None,
        gate.is_free,
        default_keychain(),
        args.build_id,
        data_root=Path(args.db).parent,
        watcher=server_watcher,
        instance=instance,
        gate=gate,
        health=HealthChecker(google, prefs_book.all, own_ports),
        permissions=permissions,
        small_lane=lane,
        changes=changes,
        local_access=access,
        indexer=indexer,
        background_jobs=not args.no_background_jobs,
        headless_shell=args.headless_shell,
        shell_grants=shell_grants,
    )
    if started["reason"] == "restarted-after-crash" and scheduler is not None and scheduler.updates is not None and server_watcher.status().installed:
        scheduler.updates.add("watcher", "Background watcher", "The store restarted itself",
                              "The chat store stopped unexpectedly and the background watcher started it again. Any run that was in progress is marked interrupted on the Scheduled page.", "report")
    print(f"chatstore on http://127.0.0.1:{server.server_port}  db: {args.db}", file=sys.stderr)
    exit_on_signals()  # `kill` and a closed Terminal run the cleanup below
    try:
        server.serve_forever()
    finally:
        instance.mark_clean_exit()  # the next start reads this as a clean restart, not a crash
        uitokenfile.remove(Path(args.db).parent)  # the clean exit takes the token file away (uitokenfile.py)
        if scheduler:
            scheduler.close()
        indexer.close()  # joins the meaning-index thread and stops the embedding model, if they were started
        if on_demand:
            on_demand.close()  # never leave the summary model running after the store stops
        # the sandbox, its proxy and the hidden browser are stopped too (not removed: files in /work stay)
        if headless is not None:
            headless.stop()
        if sandbox is not None:
            sandbox.stop()
        JOBS.stop_all()  # no background command outlives the store


if __name__ == "__main__":
    main()
