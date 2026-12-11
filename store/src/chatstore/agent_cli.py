"""Margin's agent from the command line: a local model works in ONE folder with the same tools as in the app.

    python -m chatstore.agent_cli --folder <dir> --task <file> [--transcript <file>] [--max-steps 30] [--write-ok tests/,src/] [--shell-ok "uv run pytest,npx vitest"]

The tool list comes from the model server (`GET /tools`) and each call runs there (`POST /tools`, header `x-tool-cwd`), the same
way the app does it. Before every call the store's own folder guard (`folderguard.check`) judges where the paths really lead:
nothing outside `--folder`, nothing in the store's private folder, ever. Nobody is there to answer a question, so a call the
app would ASK about is refused here. Two more limits the app does not have: a write must land under a `--write-ok` prefix, and the
shell runs only commands that start with a `--shell-ok` prefix. It never talks to the chat store and never makes a chat: the
transcript file is the only record. It ends when the model replies with plain text starting DONE or STUCK, or at `--max-steps`.
"""

from __future__ import annotations

import argparse
import json
import os
import sys
import urllib.error
import urllib.request
from collections.abc import Callable
from dataclasses import dataclass
from pathlib import Path

from . import digest
from .agent_compact import (
    AgentError,
    Compactor,
    SUMMARY_NOTE,
    SUMMARY_PROMPT,
    THRESHOLD,
    WINDOW,
    choose_cut,
    post as _post,
    tokens,
)
from .agent_memory import RunMemory
from .digest import OutputStore
from .folderguard import GuardRoots, check

MODEL = "http://127.0.0.1:8123"
TOOL_NAMES = ("read_file", "file_glob_search", "grep_search", "write_file", "edit_file", "exec_shell_command", "get_info")
WRITING = ("write_file", "edit_file")
RESULT_CHARS = 6_000
MAX_SAME_CALL = 2  # the same tool with the same arguments is run at most this many times; the next time it is refused with a nudge
SYSTEM = (
    "You are a careful coding agent working in one folder through tools. Read the code before you write. Write small, correct code. "
    "Run the tests and fix failures. Nobody can answer a question: choose sensibly. When you are finished and the checks pass, reply with a "
    "final message that starts with DONE and a short summary. If you cannot finish, reply starting with STUCK and say why."
)


@dataclass
class Limits:
    folder: Path
    write_ok: tuple[str, ...]
    shell_ok: tuple[str, ...]
    data_dir: Path
    max_steps: int = 30
    window: int = WINDOW
    memory: RunMemory | None = None
    threshold: float = THRESHOLD
    summary_url: str | None = None


OUTPUT_READ_DEFINITION: dict[str, object] = {
    "type": "function",
    "function": {
        "name": "output_read",
        "description": "Read more of a long tool result by its id (from a '[full text: output_read id=...]' line).",
        "parameters": {
            "type": "object",
            "properties": {
                "id": {"type": "string"},
                "offset": {"type": "integer"},
                "length": {"type": "integer"}
            },
            "required": ["id"]
        }
    }
}


def tool_definitions(model: str) -> list[dict[str, object]]:
    """The model server's tools, limited to the ones this command offers."""
    try:
        with urllib.request.urlopen(f"{model}/tools", timeout=30) as response:
            listing = json.load(response)
    except (urllib.error.URLError, OSError, ValueError) as error:
        raise AgentError(f"could not read the tool list ({error})") from error
    out: list[dict[str, object]] = []
    for item in listing if isinstance(listing, list) else []:
        if isinstance(item, dict) and item.get("tool") in TOOL_NAMES and isinstance(item.get("definition"), dict):
            out.append(item["definition"])
    out.append(OUTPUT_READ_DEFINITION)
    return out


def refusal(tool: str, args: dict[str, object], limits: Limits) -> str:
    """Why this call is not allowed, or '' when it may run."""
    verdict = check(tool, args, folder=limits.folder, home=Path.home(), roots=GuardRoots(data_dir=limits.data_dir), granted=[])
    if verdict.get("verdict") == "blocked":
        return f"refused: the folder guard blocks this ({verdict.get('blocked')})"
    if verdict.get("verdict") != "allow":
        return "refused: this reaches outside the folder you were given, and nobody is here to allow it"
    if tool in WRITING:
        path = args.get("path")
        if not isinstance(path, str):
            return "refused: a write needs a path"
        target = Path(path) if os.path.isabs(path) else limits.folder / path
        try:
            relative = target.resolve().relative_to(limits.folder.resolve()).as_posix()
        except ValueError:
            return "refused: writes stay inside the folder"
        if not any(relative.startswith(prefix) for prefix in limits.write_ok):
            return f"refused: you may only write under {', '.join(limits.write_ok)}"
    if tool == "exec_shell_command":
        command = args.get("command")
        if not isinstance(command, str) or not any(command.strip().startswith(prefix) for prefix in limits.shell_ok):
            return f"refused: the shell runs only commands that start with: {', '.join(limits.shell_ok)}"
        if any(mark in command for mark in (";", "&&", "||", "|", "`", "$(", ">", "<")):
            return "refused: one plain command at a time (no ; && || | > < or substitutions)"
    return ""


def run_tool(model: str, tool: str, args: dict[str, object], limits: Limits) -> str:
    why = refusal(tool, args, limits)
    if why:
        return why
    try:
        data = _post(f"{model}/tools", {"tool": tool, "params": args}, {"x-tool-cwd": str(limits.folder)}, timeout=600)
    except AgentError as error:
        return f"error: {error}"
    if "error" in data:
        return f"error: {data['error']}"
    text = data.get("plain_text_response", data.get("plainText"))  # the server's field; the app's own name for it is plainText
    return digest.clip_with_ref(text if isinstance(text, str) else json.dumps(data), RESULT_CHARS)


def run(task: str, limits: Limits, transcript: Path, model: str = MODEL) -> str:
    """Work on the task. -> 'DONE ...', 'STUCK ...' or 'LIMIT'. Everything is written to the transcript."""
    digest.configure(OutputStore(transcript.parent / (transcript.stem + "-outputs")))
    try:
        return _run(task, limits, transcript, model)
    finally:
        digest.configure(None)


def _run(task: str, limits: Limits, transcript: Path, model: str = MODEL) -> str:
    """Work on the task. -> 'DONE ...', 'STUCK ...' or 'LIMIT'. Everything is written to the transcript."""
    tools = tool_definitions(model)
    if not tools:
        raise AgentError("the model server offers none of the tools this command uses")
    messages: list[dict[str, object]] = [{"role": "system", "content": SYSTEM}, {"role": "user", "content": task}]
    if limits.memory:
        resumed = limits.memory.resume_text()
        if resumed:
            messages[1]["content"] = task + "\n\nYour notes from the earlier run on this task:\n" + resumed

    def note(text: str) -> None:
        with open(transcript, "a", encoding="utf-8") as handle:
            handle.write(text + "\n")
        if limits.memory:
            with open(limits.memory.log_path(), "a", encoding="utf-8") as handle:
                handle.write(text + "\n")

    note(f"# TASK ({limits.folder})\n{task}\n")
    wrote = False
    compactor = Compactor(model, limits.window, limits.memory.episode if limits.memory else None, limits.threshold, limits.summary_url)
    seen: dict[str, int] = {}
    for step in range(1, limits.max_steps + 1):
        if step == max(2, limits.max_steps // 3) and not wrote:
            messages.append({"role": "user", "content": f"You have used {step - 1} of {limits.max_steps} steps and written nothing. Stop searching: write the code now with write_file or edit_file, then run the tests."})
        reply = _post(f"{model}/v1/chat/completions", {"messages": compactor.prepare(messages), "tools": tools, "temperature": 0.2, "max_tokens": 4000, "stream": False, "chat_template_kwargs": {"enable_thinking": False}})
        choices = reply.get("choices")
        message = choices[0].get("message") if isinstance(choices, list) and choices and isinstance(choices[0], dict) else None
        if not isinstance(message, dict):
            raise AgentError("the model sent no message")
        calls = message.get("tool_calls") if isinstance(message.get("tool_calls"), list) else []
        messages.append({k: v for k, v in message.items() if k in ("role", "content", "tool_calls")})
        if not calls:
            final = str(message.get("content") or "").strip()
            note(f"## step {step} FINAL\n{final}")
            outcome = final if final.startswith(("DONE", "STUCK")) else f"STUCK (no DONE or STUCK) {final[:200]}"
            if limits.memory:
                limits.memory.progress(outcome, task)
                limits.memory.sync(messages)
            return outcome
        for call in calls:
            function = call.get("function", {}) if isinstance(call, dict) else {}
            name = str(function.get("name", ""))
            try:
                args = json.loads(function.get("arguments") or "{}")
            except ValueError:
                args = None
            wrote = wrote or name in WRITING
            key = f"{name} {json.dumps(args, sort_keys=True)}" if isinstance(args, dict) else ""
            seen[key] = seen.get(key, 0) + 1
            if key and seen[key] > MAX_SAME_CALL:
                result = f"refused: you already ran this exact call {MAX_SAME_CALL} times. Your earlier outputs are above; use them, or write the code now."
            elif name == "output_read" and isinstance(args, dict):
                result = digest.output_read(args.get("id"), args.get("offset", 0), args.get("length", 4000))
            elif isinstance(args, dict) and name in TOOL_NAMES:
                result = run_tool(model, name, args, limits)
            else:
                result = "refused: unknown tool or arguments that are not an object"
            note(f"## step {step} {name} {json.dumps(args)[:240]}\n{result[:1500]}")
            messages.append({"role": "tool", "tool_call_id": call.get("id", "") if isinstance(call, dict) else "", "content": result})
        if limits.memory:
            limits.memory.sync(messages)
    note("## STOPPED: step limit")
    if limits.memory:
        limits.memory.progress("LIMIT", task)
        limits.memory.sync(messages)
    return "LIMIT"


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(prog="chatstore.agent_cli")
    parser.add_argument("--folder", required=True, type=Path)
    parser.add_argument("--task", required=True, type=Path, help="a text file with the task")
    parser.add_argument("--transcript", type=Path, default=Path("agent-transcript.log"))
    parser.add_argument("--max-steps", type=int, default=30)
    parser.add_argument("--write-ok", default="tests/,src/", help="comma list of folder prefixes a write may land in")
    parser.add_argument("--shell-ok", default="uv run --directory store ,npm --prefix ui/apps/chat exec vitest ,grep ,ls ,wc ", help="comma list of command prefixes the shell may run")
    parser.add_argument("--data-dir", type=Path, default=Path.home() / ".margin", help="the store's private folder, always off limits")
    parser.add_argument("--model", default=MODEL)
    parser.add_argument("--window", type=int, default=WINDOW, help="the model's context window in tokens")
    parser.add_argument("--threshold", type=float, default=THRESHOLD, help="the share of the window where compaction starts (0.6, 0.7, or 0.8)")
    parser.add_argument("--summary-url", default=None, help="the small model's URL for writing summaries (e.g. http://127.0.0.1:8124)")
    parser.add_argument("--memory-dir", type=Path, default=None, help="a folder where the run keeps its memory (notebook, episodes, progress)")
    parser.add_argument("--name", default=None, help="the run's name in the memory folder (default: the task file's stem)")
    args = parser.parse_args(argv)
    folder = args.folder.resolve()
    if not folder.is_dir():
        print(f"not a folder: {folder}", file=sys.stderr)
        return 2
    memory = RunMemory(args.memory_dir, args.name or args.task.stem) if args.memory_dir else None
    limits = Limits(folder, tuple(p for p in args.write_ok.split(",") if p), tuple(p for p in args.shell_ok.split(",") if p), args.data_dir, args.max_steps, args.window, memory, args.threshold, args.summary_url)
    try:
        outcome = run(args.task.read_text(encoding="utf-8"), limits, args.transcript, args.model)
    except AgentError as error:
        print(f"stopped: {error}", file=sys.stderr)
        return 3
    print(outcome[:400])
    return 0 if outcome.startswith("DONE") else 1


if __name__ == "__main__":
    raise SystemExit(main())
