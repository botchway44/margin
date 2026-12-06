"""HTTP API for the UI. Listens on 127.0.0.1 only. Standard library only.

    POST /api/episodes {convId, index, messages, summary, title}   save the text a compaction summarized as files
    POST /api/sandbox/run {command, timeout} | /reset | /mode {mode}   the sandbox machine (sandbox.py); GET /api/sandbox is its status
    POST /api/summarize {messages, prompt} -> {summary}    a small model writes the compaction summary
    GET  /api/workspace                             the opened folder and a description of it; POST {path} sets it (null clears)
    GET  /api/memory                                the tutor notes (rules + progress) for the system message
    GET  /api/<table>?order=<field>&desc=1        every document
    POST /api/<table>/get     {"ids": [...]}                     -> [doc|null, ...] in the same order
    POST /api/<table>/put     {"docs": [...]}                    insert or replace
    POST /api/<table>/add     {"docs": [...]}                    insert only; 409 if an id exists
    POST /api/<table>/delete  {"ids": [...]}
    POST /api/<table>/query   {"field","op":"eq|in|gte|lt|between","value","sort"?}  -> [doc, ...]
    POST /api/<table>/delete-where {"field","op","value"}        -> {"deleted": n}
"""

from __future__ import annotations

import argparse
import json
import time
import os
import shutil
import sys
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import parse_qs, urlparse

from .db import Conflict, Store
from .memory import load_memory
from .consolidate import Consolidator, notes_for
from .episodes import SAFE_ID, save_episode
from . import runlog
from .providers import PROVIDERS, ProviderError, Providers
from .sandbox import Sandbox, SandboxError
from .workspace import WorkspaceFile, describe
from .worknotes import ensure as ensure_notes, folder_dir, snapshot
from .ondemand import OnDemandServer, exit_on_signals
from .transfer import TransferError, find_folders, transfer
from .summarize import SummaryTruncated, SummaryUnavailable, summarize


def make_server(
    store: Store,
    port: int = 0,
    allowed_origins: set[str] | None = None,
    memory_dir: Path | None = None,
    summary_url: str | None = None,
    summary_server: OnDemandServer | None = None,
    workspace_file: Path | None = None,
    episodes_dir: Path | None = None,
    consolidator: Consolidator | None = None,
    providers: Providers | None = None,
    notes_dir: Path | None = None,
    log_dir: Path | None = None,
    sandbox: Sandbox | None = None,
    chats_dir: Path | None = None,
) -> ThreadingHTTPServer:
    """allowed_origins: browser origins that may call this API. None means any local page."""

    workspace = WorkspaceFile(workspace_file) if workspace_file else None

    class Handler(BaseHTTPRequestHandler):
        def _cors(self) -> None:
            origin = self.headers.get("Origin")
            if origin and (allowed_origins is None or origin in allowed_origins):
                self.send_header("Access-Control-Allow-Origin", origin)
                self.send_header("Access-Control-Allow-Headers", "content-type")
                self.send_header("Access-Control-Allow-Methods", "GET, POST, OPTIONS")

        def _send(self, status: int, body: object) -> None:
            data = json.dumps(body).encode()
            self.send_response(status)
            self._cors()
            self.send_header("content-type", "application/json")
            self.send_header("content-length", str(len(data)))
            self.end_headers()
            self.wfile.write(data)

        def do_OPTIONS(self) -> None:
            self.send_response(204)
            self._cors()
            self.end_headers()

        def do_GET(self) -> None:
            url = urlparse(self.path)
            parts = url.path.strip("/").split("/")
            if parts == ["health"]:
                return self._send(200, {"ok": True})
            if parts == ["api", "memory"]:
                text, used = load_memory(memory_dir) if memory_dir else ("", [])
                return self._send(
                    200,
                    {"text": text, "files": used, "episodesDir": str(episodes_dir) if episodes_dir else None,
                     "memoryDir": str(memory_dir) if memory_dir else None},
                )
            if parts == ["api", "workspace"]:
                folder = workspace.current() if workspace else None
                return self._send(
                    200,
                    {
                        "path": folder,
                        "text": describe(Path(folder), notes_dir) if folder else "",
                        "notesDir": str(folder_dir(notes_dir, Path(folder))) if folder and notes_dir else None,
                        "recent": workspace.recent() if workspace else [],
                    },
                )
            if parts == ["api", "episodes"]:
                return self._episode_notes(url.query)
            if parts == ["api", "episodes", "consolidate"]:
                return self._merge_status(url.query)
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
            if parts == ["api", "summarizer"]:
                if providers is None:
                    return self._send(404, {"error": "not enabled"})
                return self._send(200, providers.describe())
            if len(parts) == 2 and parts[0] == "api":
                query = parse_qs(url.query)
                try:
                    return self._send(
                        200,
                        store.all(parts[1], query.get("order", [None])[0], query.get("desc") == ["1"]),
                    )
                except ValueError as error:
                    return self._send(400, {"error": str(error)})
            self._send(404, {"error": "not found"})

        def do_POST(self) -> None:
            parts = urlparse(self.path).path.strip("/").split("/")
            if parts == ["api", "summarize"]:
                return self._summarize()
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
            if parts == ["api", "folder", "find"] or parts == ["api", "folder", "transfer"]:
                return self._folders(parts[2])
            if len(parts) == 3 and parts[:2] == ["api", "sandbox"] and parts[2] in ("run", "check", "reset", "mode"):
                return self._sandbox(parts[2])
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
                if action == "delete":
                    store.delete(table, body["ids"])
                    return self._send(200, {"ok": True})
                if action == "query":
                    return self._send(
                        200, store.query(table, body["field"], body["op"], body["value"], body.get("sort"))
                    )
                if action == "delete-where":
                    n = store.delete_where(table, body["field"], body["op"], body["value"])
                    return self._send(200, {"deleted": n})
                return self._send(404, {"error": f"unknown action: {action}"})
            except Conflict as error:
                self._send(409, {"error": f"id already exists: {error}"})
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
            """A folder of its own for one chat, to work in when nothing else was chosen for it."""
            if self.headers.get("content-type", "").split(";")[0].strip() != "application/json":
                return self._send(415, {"error": "content-type must be application/json"})
            if chats_dir is None:
                return self._send(404, {"error": "not enabled"})
            try:
                body = json.loads(self.rfile.read(int(self.headers.get("content-length", 0))) or b"{}")
                conv_id = str(body["convId"])
                if not SAFE_ID.match(conv_id):
                    raise ValueError("bad conversation id")
                folder = chats_dir / conv_id
                folder.mkdir(parents=True, exist_ok=True)
            except (ValueError, KeyError, OSError, json.JSONDecodeError) as error:
                return self._send(400, {"error": f"bad request: {error}"})
            self._send(200, {"path": str(folder.resolve())})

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
                return self._send(200, {"mode": sandbox.set_mode(str(body["mode"]))})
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

        def _episode_notes(self, query_string: str) -> None:
            query = parse_qs(query_string)
            conv_id = query.get("convId", [""])[0]
            try:
                expect = int(query.get("expect", ["0"])[0])
            except ValueError:
                expect = 0
            if episodes_dir is None or not SAFE_ID.match(conv_id):
                return self._send(200, {"usable": False})
            self._send(200, notes_for(episodes_dir / conv_id, expect))

        def _merge_status(self, query_string: str) -> None:
            conv_id = parse_qs(query_string).get("convId", [""])[0]
            if consolidator is None or not SAFE_ID.match(conv_id):
                return self._send(200, {"available": False, "running": False, "error": None})
            self._send(
                200,
                {
                    "available": shutil.which("claude") is not None,
                    "running": consolidator.running(conv_id),
                    "error": consolidator.last_error.get(conv_id),
                },
            )

        def _consolidate(self) -> None:
            if self.headers.get("content-type", "").split(";")[0].strip() != "application/json":
                return self._send(415, {"error": "content-type must be application/json"})
            if consolidator is None or episodes_dir is None:
                return self._send(404, {"error": "consolidation is not enabled"})
            try:
                body = json.loads(self.rfile.read(int(self.headers.get("content-length", 0))) or b"{}")
                conv_id = str(body["convId"])
                if not SAFE_ID.match(conv_id):
                    raise ValueError("bad conversation id")
            except (ValueError, KeyError, json.JSONDecodeError) as error:
                return self._send(400, {"error": f"bad request: {error}"})
            # The summary text leaves this machine: only when the request says the person agreed.
            if body.get("allowExternal") is not True:
                return self._send(403, {"error": "this sends your chat text to Claude: the request must say allowExternal"})
            if shutil.which("claude") is None and consolidator.command is None:
                return self._send(404, {"error": "the claude command is not installed"})
            self._send(202, {"started": consolidator.start(conv_id)})

        def _save_episode(self) -> None:
            if self.headers.get("content-type", "").split(";")[0].strip() != "application/json":
                return self._send(415, {"error": "content-type must be application/json"})
            if episodes_dir is None:
                return self._send(404, {"error": "episodes are not enabled"})
            try:
                body = json.loads(self.rfile.read(int(self.headers.get("content-length", 0))) or b"{}")
                messages = body["messages"]
                if not isinstance(messages, list):
                    raise ValueError("messages must be a list")
                paths = save_episode(
                    episodes_dir, str(body["convId"]), body["index"], messages, str(body.get("summary", "")), str(body.get("title", ""))
                )
            except (ValueError, KeyError, json.JSONDecodeError) as error:
                return self._send(400, {"error": f"bad request: {error}"})
            if notes_dir is not None and workspace is not None and (current := workspace.current()):
                # Keep a copy of the working notes as they were at this compaction.
                snapshot(folder_dir(notes_dir, Path(current)), f"episode-{body['index']:02d}")
            self._send(200, paths)

        def _set_workspace(self) -> None:
            if self.headers.get("content-type", "").split(";")[0].strip() != "application/json":
                return self._send(415, {"error": "content-type must be application/json"})
            if workspace is None:
                return self._send(404, {"error": "workspace is not enabled"})
            try:
                body = json.loads(self.rfile.read(int(self.headers.get("content-length", 0))) or b"{}")
                if body.get("path") is None:
                    workspace.clear()
                    return self._send(200, {"path": None})
                chosen = workspace.set(str(body["path"]))
                if notes_dir is not None:
                    ensure_notes(notes_dir, Path(chosen))  # the notes folder exists as soon as a folder is opened
                return self._send(200, {"path": chosen})
            except (ValueError, json.JSONDecodeError) as error:
                self._send(400, {"error": f"bad request: {error}"})

        def _summarize(self) -> None:
            if self.headers.get("content-type", "").split(";")[0].strip() != "application/json":
                return self._send(415, {"error": "content-type must be application/json"})
            try:
                body = json.loads(self.rfile.read(int(self.headers.get("content-length", 0))))
                messages, prompt = body["messages"], body["prompt"]
                if not isinstance(messages, list) or not isinstance(prompt, str) or not prompt.strip():
                    raise ValueError("need messages (a list) and prompt (text)")
            except (ValueError, KeyError, json.JSONDecodeError) as error:
                return self._send(400, {"error": f"bad request: {error}"})
            chosen = providers.current() if providers is not None else {"provider": "local-small", "model": ""}
            if chosen["provider"] == "chat-model":
                return self._send(503, {"error": "the chat model is chosen to write summaries", "fallback": True})
            if chosen["provider"] in PROVIDERS and PROVIDERS[chosen["provider"]].binary:
                try:
                    started = time.monotonic()
                    text, who = providers.summarize(chosen["provider"], chosen["model"], messages, prompt)  # type: ignore[union-attr]
                except ProviderError as error:
                    return self._send(502, {"error": str(error), "fallback": False})
                return self._send(200, {"summary": text, "model": who, "prompt_tokens": 0, "wall_ms": int((time.monotonic() - started) * 1000)})
            try:
                if summary_server is not None:  # load the small model now, unload it when idle
                    with summary_server.use() as url:
                        result = summarize(url, messages, prompt)
                else:
                    result = summarize(summary_url, messages, prompt)
            except SummaryUnavailable as error:
                # "fallback" is true only when no summary model is set up at all. If one is set up
                # and failed, the chat must not quietly switch to the big model: it would block the
                # user's chat for minutes.
                no_model = summary_server is None and summary_url is None
                return self._send(503, {"error": str(error), "fallback": no_model})
            except SummaryTruncated as error:
                return self._send(502, {"error": str(error)})
            self._send(
                200,
                {"summary": result.text, "model": result.model, "prompt_tokens": result.prompt_tokens, "wall_ms": result.wall_ms},
            )

        def log_message(self, format: str, *args: object) -> None:
            pass

    return ThreadingHTTPServer(("127.0.0.1", port), Handler)


def import_command(argv: list[str]) -> None:
    """chatstore import FILE [--db PATH]: load a UI export (.zip or .jsonl) into the database."""
    from .importer import import_file

    parser = argparse.ArgumentParser(prog="chatstore import")
    parser.add_argument("file")
    parser.add_argument("--db", default=str(Path.home() / ".llama-ui-lab" / "chats.db"))
    args = parser.parse_args(argv)
    Path(args.db).parent.mkdir(parents=True, exist_ok=True)
    store = Store(args.db)
    result = import_file(store, Path(args.file))
    store.close()
    print(f"imported {result.imported} conversations ({result.messages} messages), skipped {result.skipped} already there")


def main() -> None:
    if len(sys.argv) > 1 and sys.argv[1] == "import":
        return import_command(sys.argv[2:])
    parser = argparse.ArgumentParser(prog="chatstore")
    parser.add_argument("--port", type=int, default=8124)
    parser.add_argument("--db", default=str(Path.home() / ".llama-ui-lab" / "chats.db"))
    parser.add_argument("--summary-url", default=None, help="a llama-server that writes compaction summaries, e.g. http://127.0.0.1:8125")
    parser.add_argument("--summary-model", default=None, help="a GGUF file: loaded when a summary is needed, unloaded when idle")
    parser.add_argument("--llama-server", default=str(Path.home() / ".local/share/llama.cpp/bin/llama-server"))
    parser.add_argument("--summary-idle", type=float, default=120, help="seconds to keep the summary model after its last use")
    parser.add_argument("--chats-dir", default=str(Path.home() / ".llama-ui-lab" / "chats"))
    parser.add_argument("--no-sandbox", action="store_true", help="do not offer the sandbox machine")
    parser.add_argument("--log-dir", default=str(Path.home() / ".llama-ui-lab" / "logs"))
    parser.add_argument("--notes-dir", default=str(Path.home() / ".llama-ui-lab" / "workspaces"))
    parser.add_argument("--episodes-dir", default=str(Path.home() / ".llama-ui-lab" / "episodes"))
    parser.add_argument("--summarizer-file", default=str(Path.home() / ".llama-ui-lab" / "summarizer.json"))
    parser.add_argument("--workspace-file", default=str(Path.home() / ".llama-ui-lab" / "workspace.json"))
    parser.add_argument("--memory-dir", default=str(Path.home() / ".llama-ui-lab" / "memory"))
    parser.add_argument(
        "--allow-origin",
        action="append",
        default=["http://127.0.0.1:8123", "http://localhost:8123"],
        help="browser origin allowed to call the API (repeatable); default is the UI on :8123",
    )
    args = parser.parse_args()
    Path(args.db).parent.mkdir(parents=True, exist_ok=True)
    on_demand = (
        OnDemandServer(
            args.llama_server,
            args.summary_model,
            args.summary_idle,
            log_path=Path(args.db).parent / "summary-model.log",
            pid_path=Path(args.db).parent / "summary-model.pid",
        )
        if args.summary_model
        else None
    )
    sandbox = None if args.no_sandbox else Sandbox(Path.home() / ".llama-ui-lab" / "sandbox")
    if sandbox is not None:
        import threading
        import time

        def stop_when_idle() -> None:
            while True:
                time.sleep(60)
                try:
                    sandbox.stop_idle(1800)  # nobody used it for 30 minutes: stop it (it is not removed)
                except Exception:  # noqa: BLE001  never let housekeeping kill the store
                    pass

        threading.Thread(target=stop_when_idle, daemon=True).start()
    server = make_server(
        Store(args.db), args.port, set(args.allow_origin), Path(args.memory_dir), args.summary_url, on_demand,
        Path(args.workspace_file),
        Path(args.episodes_dir),
        Consolidator(Path(args.episodes_dir)),
        Providers(Path(args.summarizer_file), Path(args.episodes_dir).parent / "claude-run", local_available=bool(args.summary_model or args.summary_url)),
        Path(args.notes_dir),
        Path(args.log_dir),
        sandbox,
        Path(args.chats_dir),
    )
    print(f"chatstore on http://127.0.0.1:{server.server_port}  db: {args.db}", file=sys.stderr)
    exit_on_signals()  # `kill` and a closed Terminal run the cleanup below
    try:
        server.serve_forever()
    finally:
        if on_demand:
            on_demand.close()  # never leave the summary model running after the store stops


if __name__ == "__main__":
    main()
