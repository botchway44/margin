#!/usr/bin/env python3
"""Follow what is happening: errors from llama-server, errors from the store, and what the chat app reports.

    ./logs.sh              follow, showing warnings, errors and the app's events (a quiet view)
    ./logs.sh --all        follow everything
    ./logs.sh --last 50    show the last 50 lines of that view and exit
"""
from __future__ import annotations

import json
import re
import sys
import time
from datetime import date
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent / "store" / "src" / "chatstore"))
from datadir import data_dir  # noqa: E402  the one rule for where Margin keeps its files (stdlib only)

LOGS = data_dir() / "logs"
RED, YELLOW, DIM, RESET = "\033[31m", "\033[33m", "\033[2m", "\033[0m"
# llama-server prints " W " / " E " after the time stamp; the store prints Python tracebacks
LEVEL = re.compile(r"^\S+\s+(?:\d+\s+)?([WE])\s")
NOISE = re.compile(r"print_timing|slot update_slots|launch_slot|srv\s+log_server_request|get_slot|prompt processing|graphs reused|graph reallocs|release: id|cache state|prompt cache")


def show_app(line: str) -> str | None:
    try:
        e = json.loads(line)
    except json.JSONDecodeError:
        return None
    kind = e.get("kind", "")
    bad = any(w in kind for w in ("fail", "error", "blocked", "stopped", "denied"))
    data = json.dumps(e.get("data"), ensure_ascii=False)
    colour = RED if bad else YELLOW if "ask" in kind else ""
    conv = (e.get("conv") or "")[:8]
    return f"{colour}{e['t']}  app  {kind:<22} {conv:<8} {data}{RESET if colour else ''}"


# the logs the store writes itself (store/src/chatstore/sourcelog.py): one line each, "time part event key=value ..."
OWN_LOGS = ("scheduler", "sandbox", "browser", "tools", "summaries", "updates")
TROUBLE = re.compile(r"status=(error|failed|busy)|\.failed|\.skipped|\.missed|\.interrupted|job\.paused|ok=no|exit=[1-9]|timed_out=yes")


def show_own(name: str, line: str, everything: bool) -> str | None:
    line = line.rstrip("\n")
    bad = bool(TROUBLE.search(line))
    if not line or not (everything or bad):
        return None
    return f"{RED if bad else DIM}{name:<13}{line[:400]}{RESET}"


def show_server(name: str, line: str, everything: bool) -> str | None:
    line = line.rstrip("\n")
    if not line:
        return None
    m = LEVEL.match(line)
    bad = bool(m) or "Traceback" in line or "Error" in line[:80] or "exception" in line
    if not everything and (not bad or NOISE.search(line)):
        return None
    colour = RED if (m and m.group(1) == "E") or "Traceback" in line else YELLOW if bad else DIM
    return f"{colour}{name:<13}{line[:400]}{RESET}"


def main() -> None:
    args = sys.argv[1:]
    everything = "--all" in args
    last = int(args[args.index("--last") + 1]) if "--last" in args else 0
    sources = {"llama-server": LOGS / "llama-server.log", "store": LOGS / "store.log", "app": LOGS / f"app-{date.today()}.jsonl",
               **{name: LOGS / f"{name}.log" for name in OWN_LOGS}}
    LOGS.mkdir(parents=True, exist_ok=True)
    handles: dict[str, object] = {}

    def render(name: str, line: str) -> str | None:
        if name in OWN_LOGS:
            return show_own(name, line, everything)
        return show_app(line) if name == "app" else show_server(name, line, everything)

    if last:
        out: list[str] = []
        for name, path in sources.items():
            if path.exists():
                out += [r for r in (render(name, l) for l in path.read_text(errors="replace").splitlines()[-4000:]) if r]
        for r in out[-last:]:
            print(r)
        return
    print(f"following {LOGS}  (Ctrl-C to stop; --all shows everything)")
    while True:
        today = LOGS / f"app-{date.today()}.jsonl"
        sources["app"] = today
        for name, path in sources.items():
            if name not in handles or (name == "app" and getattr(handles[name], "name", "") != str(today)):
                if path.exists():
                    h = path.open(errors="replace")
                    h.seek(0, 2)  # start at the end: only new lines
                    handles[name] = h
            h = handles.get(name)
            while h:
                line = h.readline()
                if not line:
                    break
                shown = render(name, line)
                if shown:
                    print(shown, flush=True)
        time.sleep(0.5)


if __name__ == "__main__":
    try:
        main()
    except KeyboardInterrupt:
        pass
