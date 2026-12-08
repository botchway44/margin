"""The sandbox machine: a small Linux machine in a container for running commands."""

from __future__ import annotations

from ..sandbox import Sandbox as Machine
from .base import Connector, ToolReply, tool_definition

MAX_TOOL_SECONDS = 300


class Sandbox(Connector):
    id = "sandbox"
    label = "Sandbox machine"
    description = "A small Linux machine in a container where it can run commands and keep files. It cannot reach your Mac or your files."
    read_only = False  # it can write files in its own /work folder
    default = True

    def __init__(self, sandbox: object | None = None) -> None:
        self.machine = sandbox

    setup_route = "/runtime"

    def usable(self) -> bool:
        return self.machine is not None

    def setup_needed(self) -> str | None:
        return self.machine.setup_needed() if isinstance(self.machine, Machine) else None

    def tools(self) -> list[dict]:
        return [tool_definition("sandbox_run", "Run a shell command in the sandbox machine and get its output.",
                                {"command": {"type": "string"}, "timeout": {"type": "integer", "description": "seconds, default 120"}}, ["command"])]

    def prompt(self, grant: dict, job: dict) -> str:
        return "You have a sandbox (a small Linux machine in a container: run commands with sandbox_run; files you keep go in /work)."

    def run_tool(self, name: str, args: dict, grant: dict, state: dict) -> ToolReply:
        if self.machine is None:
            return "The sandbox is not available.", False
        timeout = max(1, min(int(args.get("timeout") or 120), MAX_TOOL_SECONDS, int(state.get("left", MAX_TOOL_SECONDS))))
        done = self.machine.run(str(args.get("command", "")), timeout)
        tail = f"\n[exit code {done['exitCode']}]" if done.get("exitCode") not in (0, None) else ""
        return str(done.get("output", "")) + tail, done.get("exitCode") in (0, None)
