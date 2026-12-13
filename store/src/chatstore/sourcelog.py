"""One readable log file per part of Margin, in ~/.margin/logs (sandbox.log, scheduler.log, browser.log, ...).

    2026-12-09T10:15:02 scheduler run.finish job=ab12cd34 name="Morning mail" status=ok seconds=12.4

A line is a time, the part, an event and `key=value` pairs. Names, ids, counts, durations and outcomes only: never a
chat message, a prompt, a tool's output or its arguments, a command's text (only the program's name), or anything that
looks like a secret. Values are cut short and run through `redact`, and a key that could carry content is dropped.

Each file stops growing at MAX_BYTES: the old one moves to `<name>.log.1` (one old copy is kept) and a new one starts.
Nothing is written until `configure(folder)` runs (the store does this at start), so a test that does not ask for a
log never writes into the owner's folder.

`SOURCES` is the one list of every log file the Logs panel may show. A name from a web request is looked up here and
nowhere else: no path from outside is ever opened.
"""

from __future__ import annotations

import re
import threading
import time
from dataclasses import dataclass
from pathlib import Path

MAX_BYTES = 1_000_000
MAX_VALUE_CHARS = 160
MAX_LINE_CHARS = 600
_lock = threading.Lock()
_folder: Path | None = None


@dataclass(frozen=True)
class Source:
    id: str
    label: str
    file: str
    timed: bool  # every line starts with a time, so the 'All' view can merge it
    written_by: str  # "store": this module writes it; otherwise who does


SOURCES: tuple[Source, ...] = (
    Source("app", "App events", "", True, "the chat app, through POST /api/log (runlog.py: app-DATE.jsonl, newest day)"),
    Source("scheduler", "Scheduler", "scheduler.log", True, "store"),
    Source("sandbox", "Sandbox", "sandbox.log", True, "store"),
    Source("browser", "Browser", "browser.log", True, "store"),
    Source("tools", "Tools", "tools.log", True, "store"),
    Source("summaries", "Summaries", "summaries.log", True, "store"),
    Source("memory-tree", "Memory tree", "memory-tree.log", True, "store"),
    Source("notebook", "Notebook", "notebook.log", True, "store"),
    Source("pins", "Pins", "pins.log", True, "store"),
    Source("workspaces", "Workspaces", "workspaces.log", True, "store"),
    Source("updates", "Updates", "updates.log", True, "store"),
    Source("downloads", "Downloads", "downloads.log", True, "store"),
    Source("models", "Models", "models.log", True, "store"),
    Source("model-health", "Model health", "model-health.log", True, "store"),
    Source("store", "Chat store", "store.log", False, "run.sh / the control panel (the store's own output)"),
    Source("model", "Chat model", "llama-server.log", False, "run.sh (llama-server's output)"),
    Source("services", "Control panel", "desktop-services.log", False, "the desktop app's service controller"),
)
BY_ID = {s.id: s for s in SOURCES}
WRITERS = frozenset(s.id for s in SOURCES if s.written_by == "store")

# a value that looks like a credential is replaced, whatever key it sits under
_SECRETS = (
    re.compile(r"(?i)\b(bearer|basic)\s+[A-Za-z0-9._~+/=-]{6,}"),
    re.compile(r"(?i)\b(password|passwd|secret|token|api[_-]?key|apikey|authorization|cookie|credential)s?\b\s*[=:]\s*\S+"),
    re.compile(r"\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}(\.[A-Za-z0-9_-]*)?"),
    re.compile(r"\b(?:AKIA|ASIA)[A-Z0-9]{12,}"),
    re.compile(r"\b(?:sk|pk|rk|ghp|gho|ghs|ghu|github_pat|xox[abprs]|AKIA|AIza|ya29|glpat|hf|cfat|re)[-_][A-Za-z0-9_-]{10,}"),
    re.compile(r"\b(?=[A-Za-z0-9+/_-]*\d)(?=[A-Za-z0-9+/_-]*[A-Za-z])[A-Za-z0-9+/_-]{32,}={0,2}"),
    re.compile(r"://[^/\s:@]+:[^/\s@]+@"),  # user:password@host
)
# a key that could hold content is never written, even when the caller passes it by mistake
_CONTENT_KEYS = frozenset({"body", "text", "content", "prompt", "answer", "output", "message", "messages", "command", "cmd", "args", "arguments",
                           "password", "token", "secret", "key", "authorization", "cookie", "instructions", "result"})
_KEY = re.compile(r"^[a-z][a-z0-9_]{0,29}$")


def redact(text: str) -> str:
    for pattern in _SECRETS:
        text = pattern.sub("[redacted]", text)
    return text


# The only program names the log may carry. A command can start with anything, including a pasted key or token, so a first word that is not
# on this list is logged as "other": never the raw word.
KNOWN_PROGRAMS = frozenset({
    "ls", "cat", "head", "tail", "grep", "egrep", "fgrep", "find", "sed", "awk", "sort", "uniq", "wc", "cut", "tr", "diff", "patch", "tee", "xargs",
    "echo", "printf", "pwd", "cd", "env", "which", "whoami", "date", "sleep", "true", "false", "test", "touch", "mkdir", "rmdir", "cp", "mv", "rm", "ln",
    "chmod", "stat", "file", "du", "df", "tar", "zip", "unzip", "gzip", "gunzip", "open", "ps", "kill", "lsof", "make", "cmake", "sh", "bash", "zsh",
    "git", "gh", "npm", "npx", "pnpm", "yarn", "node", "bun", "deno", "tsc", "python", "python3", "pip", "pip3", "uv", "uvx", "pytest", "ruff", "pyright",
    "mypy", "cargo", "rustc", "go", "swift", "swiftc", "xcodebuild", "java", "javac", "gradle", "mvn", "ruby", "gem", "bundle", "php", "composer",
    "curl", "wget", "ssh", "scp", "rsync", "docker", "brew", "jq", "sqlite3", "sandbox-exec", "ollama", "llama-server", "llama-cli", "ffmpeg", "convert",
})


def program_of(command: str) -> str:
    """The program a shell command starts with, only if it is a well-known one ('pip', 'git'); any other first word is 'other', so a pasted key or
    token at the start of a command never reaches the log. Never the arguments."""
    for word in command.split():
        if "=" in word and not word.startswith(("/", ".")):
            continue  # VAR=value prefix
        name = word.rsplit("/", 1)[-1]
        return name if name in KNOWN_PROGRAMS else "other"
    return "?"


def _value(value: object) -> str:
    if isinstance(value, bool):
        return "yes" if value else "no"
    if isinstance(value, float):
        return f"{value:.1f}"
    if isinstance(value, (int, float)) or value is None:
        return str(value)
    text = redact(" ".join(str(value).split()))
    if len(text) > MAX_VALUE_CHARS:
        text = text[:MAX_VALUE_CHARS] + "..."
    return f'"{text}"' if not text or re.search(r"[\s=\"]", text) else text


def line(source: str, event: str, fields: dict[str, object], stamp: float | None = None) -> str:
    when = time.strftime("%Y-%m-%dT%H:%M:%S", time.localtime(time.time() if stamp is None else stamp))
    pairs = [f"{k}={_value(v)}" for k, v in fields.items() if _KEY.match(k) and k not in _CONTENT_KEYS]
    return f"{when} {source} {re.sub(r'[^a-z0-9_.-]', '', event)[:40]} {' '.join(pairs)}".rstrip()[:MAX_LINE_CHARS]


def configure(folder: Path | None) -> None:
    """Where the logs go. None switches them off (the default)."""
    global _folder
    _folder = folder


def write(source: str, event: str, **fields: object) -> None:
    """Add one line to the source's file. Never raises: a full disk must not stop a run."""
    folder = _folder
    if folder is None or source not in WRITERS:
        return
    path = folder / BY_ID[source].file
    text = line(source, event, fields) + "\n"
    try:
        with _lock:
            folder.mkdir(parents=True, exist_ok=True)
            if path.exists() and path.stat().st_size >= MAX_BYTES:
                path.replace(path.with_name(path.name + ".1"))
            with path.open("a", encoding="utf-8") as handle:
                handle.write(text)
    except OSError:
        pass


# ---- reading (the Logs panel) ------------------------------------------------------------------------------
STAMP = re.compile(r"^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d")
BLOCK = 256 * 1024
MAX_PAGE_LINES = 2000
MAX_SHOWN_CHARS = 2000


def path_of(folder: Path, source_id: str) -> Path | None:
    """The file behind a listed source, or None for a name that is not listed. Never builds a path from the request."""
    source = BY_ID.get(source_id)
    if source is None:
        return None
    if source.id == "app":
        days = sorted(folder.glob("app-????-??-??.jsonl"))
        return days[-1] if days else folder / "app-none.jsonl"
    return folder / source.file


def app_line(raw: str) -> str:
    """An app event (one JSON line in app-DATE.jsonl) as the same readable line the other logs use."""
    import json

    try:
        event = json.loads(raw)
    except ValueError:
        return raw[:MAX_SHOWN_CHARS]
    if not isinstance(event, dict):
        return raw[:MAX_SHOWN_CHARS]
    data = event.get("data")
    fields: dict[str, object] = {}
    if event.get("conv"):
        fields["conv"] = event["conv"]
    if isinstance(data, dict):
        fields.update({k: v if isinstance(v, (str, int, float, bool)) or v is None else json.dumps(v)[:MAX_VALUE_CHARS] for k, v in data.items()})
    elif data is not None:
        fields["data"] = str(data)
    pairs = " ".join(f"{k}={_value(v)}" for k, v in fields.items() if _KEY.match(str(k)))
    return f"{event.get('t', '')} app {event.get('kind', '?')} {pairs}".rstrip()[:MAX_SHOWN_CHARS]


def page(path: Path, lines: int, before: int | None = None, after: int | None = None) -> dict:
    """Whole lines from one block of the file, never the whole file.
    - neither cursor: the last `lines` lines.
    - `before`: the `lines` lines that end at that byte (the page above one already shown).
    - `after`: the lines written since that byte (what the Follow refresh asks for). A file now shorter than `after`
      (it was rotated) is read from its end instead, and the answer says `reset`.
    In the answer, `before` is where to ask for the lines above these (None when this page starts the file) and `end` is
    the byte after the last whole line: the next `after`. A half-written last line waits until its newline arrives."""
    try:
        size = path.stat().st_size
        reset = after is not None and after > size
        if reset or after is None:
            end = size if before is None else max(0, min(before, size))
            begin = max(0, end - BLOCK)
        else:
            end, begin = size, after
            if end - begin > BLOCK:
                begin = end - BLOCK
        with path.open("rb") as handle:
            handle.seek(begin)
            data = handle.read(end - begin)
    except OSError:
        return {"lines": [], "before": None, "end": 0}
    if begin > 0 and (after is None or reset or begin != after):
        cut = data.find(b"\n")
        begin, data = (end, b"") if cut < 0 else (begin + cut + 1, data[cut + 1:])
    if end == size and data and not data.endswith(b"\n"):
        held = len(data) - (data.rfind(b"\n") + 1)
        data, end = data[: len(data) - held], end - held
    parts = data.split(b"\n")
    if data.endswith(b"\n") or not data:
        parts.pop()
    keep = parts[-lines:]
    start = begin + sum(len(p) + 1 for p in parts[: len(parts) - len(keep)])
    text = [p.decode("utf-8", errors="replace")[:MAX_SHOWN_CHARS] for p in keep]
    return {"lines": text, "before": start if start > 0 else None, "end": end, **({"reset": True} if reset else {})}


def read(folder: Path, source_id: str, lines: int, before: int | None = None, after: int | None = None) -> dict | None:
    """One source's lines (a page), or None for a name that is not listed. 'all' merges every timed source by time."""
    lines = max(1, min(MAX_PAGE_LINES, lines))
    if source_id == "all":
        return {"lines": merged(folder, lines), "before": None, "end": 0}
    path = path_of(folder, source_id)
    if path is None:
        return None
    result = page(path, lines, before, after)
    if source_id == "app":
        result["lines"] = [app_line(x) for x in result["lines"]]
    result["name"] = path.name  # the file behind it (the app events change file at midnight): a cursor is only good for the same name
    return result


def merged(folder: Path, lines: int) -> list[str]:
    """The newest `lines` of every source that starts its lines with a time, in time order (the server and model logs have no times)."""
    found: list[tuple[str, str]] = []
    for source in SOURCES:
        if not source.timed:
            continue
        got = read(folder, source.id, lines)
        for text in got["lines"] if got else []:
            if STAMP.match(text):
                found.append((text[:19], text))
    found.sort(key=lambda row: row[0])  # stable: lines of one second keep their file's order (the clock has whole seconds only)
    return [text for _, text in found[-lines:]]


def listing(folder: Path) -> list[dict]:
    out = []
    for source in SOURCES:
        path = path_of(folder, source.id)
        try:
            stat = path.stat() if path else None
        except OSError:
            stat = None
        out.append({"id": source.id, "label": source.label, "timed": source.timed, "size": stat.st_size if stat else 0, "modified": stat.st_mtime if stat else None})
    return out
