"""Who writes the compaction summaries: a choice the user makes in the chat app's settings.

    local-small   the small local model the store loads on demand (Gemma). Nothing leaves this Mac.
    chat-model    the same model that answers in the chat (the page does that itself).
    claude        Claude, through `claude -p` (the user's own Claude Code login). Text leaves this Mac.
    codex         OpenAI, through `codex exec` (the user's own Codex login). Text leaves this Mac.

The list is fixed here: the page can only pick from it, it can never send a command to run. A model
name is checked against a strict pattern. A provider that sends text off this machine is refused
until the request says allowExternal (the settings screen asks the user to tick it).
The choice is saved in one small JSON file, so Chrome and the desktop app share it.
"""

from __future__ import annotations

import json
import re
import shutil
import subprocess
import tempfile
from dataclasses import dataclass
from pathlib import Path

MODEL_NAME = re.compile(r"^[A-Za-z0-9][A-Za-z0-9._:/-]{0,63}$")
TIMEOUT_SECONDS = 300


class ProviderError(Exception):
    """The chosen provider could not write the summary."""


@dataclass(frozen=True)
class Provider:
    id: str
    label: str
    leaves_machine: bool
    binary: str | None = None
    models: tuple[str, ...] = ()
    note: str = ""
    # How much conversation (in tokens, estimated) one summary request may carry. None: the chat model's own
    # window decides. The small local model has its own fixed window, whatever the chat model's is.
    input_tokens: int | None = None


PROVIDERS = {
    p.id: p
    for p in (
        Provider("local-small", "Small local model (loaded when needed)", False, note="Nothing leaves this Mac.", input_tokens=24_000),
        Provider("chat-model", "The chat model", False, note="Blocks the chat while it writes. Slow when memory is tight."),
        Provider("claude", "Claude (Anthropic), through Claude Code", True, "claude", ("haiku", "sonnet", "opus"),
                 "Uses your Claude login. The conversation text is sent to Anthropic.", input_tokens=150_000),
        Provider("codex", "Codex (OpenAI), through Codex CLI", True, "codex", (),
                 "Uses your Codex login. The conversation text is sent to OpenAI. Leave the model empty for its default.", input_tokens=100_000),
    )
}


def flatten(messages: list[dict]) -> str:
    parts = []
    for m in messages:
        if m.get("role") not in ("system", "user", "assistant"):
            continue
        content = m.get("content")
        if isinstance(content, list):
            content = "\n".join(str(p.get("text", "")) if p.get("type") == "text" else "[attachment]" for p in content if isinstance(p, dict))
        if isinstance(content, str) and content.strip():
            parts.append(f"[{m['role']}]\n{content.strip()}")
    return "\n\n".join(parts)


def build_input(messages: list[dict], instruction: str) -> str:
    return (
        f"Read the conversation below, then follow this instruction.\n\nINSTRUCTION: {instruction}\n\n"
        f"=== CONVERSATION ===\n{flatten(messages)}\n=== END OF CONVERSATION ===\n\nINSTRUCTION AGAIN: {instruction}\n"
    )


class Providers:
    def __init__(self, config_path: Path, run_dir: Path, local_available: bool, binaries: dict[str, str] | None = None) -> None:
        self.config_path = config_path
        self.run_dir = run_dir  # a clean folder to run the tools from, so no project instructions get loaded
        self.local_available = local_available
        self.binaries = binaries or {}

    # -- the saved choice -------------------------------------------------------------------------
    def current(self) -> dict:
        try:
            data = json.loads(self.config_path.read_text(encoding="utf-8"))
        except (OSError, json.JSONDecodeError):
            data = {}
        provider = data.get("provider")
        if provider not in PROVIDERS or (PROVIDERS[provider].leaves_machine and data.get("allowExternal") is not True):
            provider = "local-small" if self.local_available else "chat-model"
            data = {}
        model = data.get("model") if isinstance(data.get("model"), str) and MODEL_NAME.match(data["model"]) else ""
        return {"provider": provider, "model": model, "allowExternal": data.get("allowExternal") is True}

    def choose(self, provider: str, model: str = "", allow_external: bool = False) -> dict:
        if provider not in PROVIDERS:
            raise ValueError(f"unknown provider: {provider}")
        spec = PROVIDERS[provider]
        if model and not MODEL_NAME.match(model):
            raise ValueError("bad model name")
        if model and not spec.binary:
            raise ValueError("this provider has no model to choose")
        if spec.leaves_machine and not allow_external:
            raise ValueError(f"{spec.label} sends the conversation text off this machine: allowExternal is required")
        if not self.available(provider):
            raise ValueError(f"{spec.label} is not available here")
        self.config_path.parent.mkdir(parents=True, exist_ok=True)
        saved = {"provider": provider, "model": model, "allowExternal": bool(allow_external and spec.leaves_machine)}
        self.config_path.write_text(json.dumps(saved), encoding="utf-8")
        return saved

    def available(self, provider: str) -> bool:
        spec = PROVIDERS[provider]
        if spec.id == "local-small":
            return self.local_available
        if spec.binary:
            return bool(self.binaries.get(spec.binary) or shutil.which(spec.binary))
        return True

    def describe(self) -> dict:
        return {
            **self.current(),
            "providers": [
                {"id": p.id, "label": p.label, "available": self.available(p.id), "leavesMachine": p.leaves_machine,
                 "models": list(p.models), "choosesModel": bool(p.binary), "note": p.note, "inputTokens": p.input_tokens}
                for p in PROVIDERS.values()
            ],
        }

    # -- running an outside provider --------------------------------------------------------------
    def summarize(self, provider: str, model: str, messages: list[dict], instruction: str, timeout: float = TIMEOUT_SECONDS) -> tuple[str, str]:
        """-> (summary text, name of what wrote it). Only for the command-line providers."""
        spec = PROVIDERS[provider]
        binary = self.binaries.get(spec.binary or "") or shutil.which(spec.binary or "")
        if not binary:
            raise ProviderError(f"{spec.label}: the command `{spec.binary}` was not found")
        self.run_dir.mkdir(parents=True, exist_ok=True)
        prompt = build_input(messages, instruction)
        if provider == "claude":
            command = [binary, "-p", "--tools", "", "--no-session-persistence", "--disable-slash-commands",
                       "--setting-sources", "", "--strict-mcp-config", "--output-format", "json"]
            if model:
                command += ["--model", model]
            return self._run(spec, command, prompt, lambda out, _: self._claude_text(out), timeout), f"claude:{model or 'default'}"
        if provider == "codex":
            with tempfile.NamedTemporaryFile("r", suffix=".txt", dir=self.run_dir) as last:
                command = [binary, "exec", "--skip-git-repo-check", "--ephemeral", "-s", "read-only", "--color", "never", "-o", last.name]
                if model:
                    command += ["-m", model]
                command.append("-")
                text = self._run(spec, command, prompt, lambda out, _: Path(last.name).read_text(encoding="utf-8"), timeout)
            return text, f"codex:{model or 'default'}"
        raise ProviderError(f"{spec.label} is not run from here")

    def _run(self, spec: Provider, command: list[str], prompt: str, read, timeout: float = TIMEOUT_SECONDS) -> str:
        try:
            done = subprocess.run(command, input=prompt, capture_output=True, text=True, timeout=timeout,
                                  cwd=str(self.run_dir), check=False)
        except subprocess.TimeoutExpired as error:
            raise ProviderError(f"{spec.label} took more than {timeout:g} seconds") from error
        if done.returncode != 0:
            raise ProviderError(f"{spec.label} failed: {(done.stderr or done.stdout).strip()[:300]}")
        text = read(done.stdout, done.stderr).strip()
        if not text:
            raise ProviderError(f"{spec.label} returned nothing")
        return text

    @staticmethod
    def _claude_text(out: str) -> str:
        try:
            data = json.loads(out)
        except json.JSONDecodeError:
            return out
        if data.get("is_error"):
            raise ProviderError(f"Claude said: {str(data.get('result', ''))[:300]}")
        return str(data.get("result", ""))
