"""How the ledger shortens one tool step, by code and never by a model (docs/plans/memory-v2.md section 4).

Four small things, each pure: which arguments matter (`short_args`), whether the result failed (`failed`), a digest of at most
120 characters chosen by tool (`digest_of`), and up to five facts pulled by pattern from the whole result (`facts_of`)."""

from __future__ import annotations

import json
import re
from collections.abc import Callable

ARGS_MAX = 80
DIGEST_MAX = 120
FACTS_MAX = 5

# The arguments that say what a tool did, in order. A tool that is not here uses its first string argument.
KEY_ARGS = ("path", "file_path", "filepath", "file", "command", "cmd", "url", "query", "q", "pattern", "name", "id")


def _clip(text: str, limit: int) -> str:
    flat = " ".join(text.split())
    return flat if len(flat) <= limit else flat[: limit - 1].rstrip() + "…"


def parse_args(raw: str) -> dict[str, object]:
    try:
        value = json.loads(raw or "{}")
    except ValueError:
        return {}
    return value if isinstance(value, dict) else {}


def short_args(arguments: dict[str, object]) -> str:
    """The one or two arguments that matter (path, command, url, query), at most 80 characters in all."""
    picked = [str(arguments[key]) for key in KEY_ARGS if isinstance(arguments.get(key), str) and arguments[key]][:2]
    if not picked:
        picked = [value for value in arguments.values() if isinstance(value, str) and value][:1]
    return _clip(" ".join(picked), ARGS_MAX)


FAIL_START = re.compile(r"^\s*(error|failed|failure|traceback|exception|fatal|denied|permission denied)\b", re.IGNORECASE)
EXIT = re.compile(r"(?:exit(?:ed)?(?: with)?(?: code| status)?|returned)\s*[:=]?\s*(-?\d+)", re.IGNORECASE)


def exit_code(text: str) -> int | None:
    found = EXIT.findall(text)
    return int(found[-1]) if found else None


def failed(text: str) -> bool:
    """A result that begins with a failure word, or a shell result that exited non-zero."""
    if FAIL_START.match(text):
        return True
    code = exit_code(text)
    return code is not None and code != 0


def _last_line(text: str) -> str:
    lines = [line.strip() for line in text.splitlines() if line.strip()]
    return lines[-1] if lines else ""


def _lines(args: dict[str, object], text: str) -> str:
    where = short_args(args)
    return f"{where}, {len(text.splitlines())} lines" if text else f"{where}, 0 lines"


def _written(args: dict[str, object], text: str) -> str:
    body = args.get("content") if isinstance(args.get("content"), str) else args.get("new_string")
    return f"{short_args(args)}, {len(body.encode('utf-8')) if isinstance(body, str) else 0} bytes"


def _shell(args: dict[str, object], text: str) -> str:
    code = exit_code(text)
    last = _last_line(text)
    head = f"{short_args(args)}: exit {code}" if code is not None else short_args(args)
    return f"{head}; {last}" if last else head


def _first_hit(args: dict[str, object], text: str) -> str:
    first = next((line.strip().lstrip("#-* ") for line in text.splitlines() if line.strip()), "")
    return f"{short_args(args)}: {first}" if first else short_args(args)


# Margin's own tools, by name. Anything else (a connector, an outside server) gets the generic digest below.
DIGESTERS: dict[str, Callable[[dict[str, object], str], str]] = {
    "read_file": _lines, "write_file": _written, "edit_file": _written, "exec_shell_command": _shell,
    "web_fetch": _first_hit, "web_search": _first_hit, "grep_search": _first_hit, "search_chats": _first_hit,
}


def digest_of(tool: str, args: dict[str, object], text: str) -> str:
    """At most 120 characters. A tool with no rule shows the first 120 characters of its result."""
    make = DIGESTERS.get(tool)
    return _clip(make(args, text), DIGEST_MAX) if make else " ".join(text.split())[:DIGEST_MAX]


# Facts, most useful first: an error code, a failure count, a path, an address, a hash, a version, a number with a unit.
FACT_PATTERNS = (
    re.compile(r"\b[A-Z]{1,6}-\d{2,6}\b"),
    re.compile(r"\b(?:HTTP|status|error|code)\W{0,3}[1-5]\d\d\b", re.IGNORECASE),
    re.compile(r"\b\d+\s+(?:failed|passed|errors?|warnings?)\b", re.IGNORECASE),
    re.compile(r"(?:~|\.{0,2})/[\w.\-]+(?:/[\w.\-]+)+"),
    re.compile(r"https?://[^\s)\]>\"']+"),
    re.compile(r"\b(?=[0-9a-f]*\d)(?=[0-9a-f]*[a-f])[0-9a-f]{7,40}\b"),
    re.compile(r"\bv?\d+\.\d+\.\d+(?:[-+][\w.]+)?\b"),
    re.compile(r"\b\d+(?:\.\d+)?\s?(?:ms|s|MB|KB|GB|kB|%)(?!\w)"),
)


def facts_of(text: str) -> list[str]:
    """Up to five strings found by pattern in the whole result, in order of use, without repeats."""
    found: list[str] = []
    for pattern in FACT_PATTERNS:
        for match in pattern.finditer(text):
            fact = _clip(match.group(0).rstrip(".,;:"), 100)
            if fact not in found:
                found.append(fact)
            if len(found) >= FACTS_MAX:
                return found
    return found
