"""Talking to llama-server (OpenAI-compatible) and starting one on a throwaway port.

Never ports 8123 or 8124 (the owner's live model and store) and never the owner's profile: `free_port` refuses them, and a
server started here uses only the model file, port and context it is given."""

from __future__ import annotations

import json
import socket
import subprocess
import time
import urllib.error
import urllib.request
from dataclasses import dataclass
from pathlib import Path

FORBIDDEN_PORTS = frozenset({8123, 8124})
LLAMA_SERVER = "/opt/homebrew/bin/llama-server"


class ModelError(Exception):
    pass


def free_port() -> int:
    with socket.socket() as sock:
        sock.bind(("127.0.0.1", 0))
        port = int(sock.getsockname()[1])
    if port in FORBIDDEN_PORTS:
        raise ModelError("refusing a port the owner's live app uses")
    return port


def check_url(url: str) -> None:
    """A harness never talks to the live model or store."""
    for port in FORBIDDEN_PORTS:
        if f":{port}" in url:
            raise ModelError(f"refusing {url}: port {port} is the owner's live app")


@dataclass(frozen=True)
class ToolCall:
    id: str
    name: str
    arguments: str


@dataclass(frozen=True)
class Reply:
    text: str
    tool_calls: tuple[ToolCall, ...]
    prompt_tokens: int  # everything in the prompt, cached or not
    completion_tokens: int
    prompt_n: int  # tokens the server had to encode for this request (the rest came from its cache)
    cache_n: int
    wall_ms: int


def complete(url: str, messages: list[dict], tools: list[dict] | None = None, max_tokens: int = 700, seed: int | None = None,
             thinking: bool = False, timeout: float = 900) -> Reply:
    check_url(url)
    payload: dict = {"messages": messages, "max_tokens": max_tokens, "stream": False, "cache_prompt": True, "id_slot": 0,
                     "chat_template_kwargs": {"enable_thinking": thinking}}
    if tools:
        payload["tools"] = tools
    if seed is not None:
        payload["seed"] = seed
    request = urllib.request.Request(url.rstrip("/") + "/v1/chat/completions", json.dumps(payload).encode(), {"content-type": "application/json"})
    started = time.monotonic()
    try:
        with urllib.request.urlopen(request, timeout=timeout) as response:
            data = json.load(response)
    except (urllib.error.URLError, TimeoutError, ConnectionError) as error:
        raise ModelError(f"model not reachable at {url}: {error}") from error
    message = data["choices"][0]["message"]
    calls = tuple(ToolCall(str(c.get("id", f"call_{i}")), str(c["function"]["name"]), str(c["function"].get("arguments", "{}")))
                  for i, c in enumerate(message.get("tool_calls") or []))
    usage, timings = data.get("usage", {}), data.get("timings", {})
    prompt_tokens = int(usage.get("prompt_tokens", 0))
    return Reply((message.get("content") or "").strip(), calls, prompt_tokens, int(usage.get("completion_tokens", 0)),
                 int(timings.get("prompt_n", prompt_tokens)), int(timings.get("cache_n", 0)), int((time.monotonic() - started) * 1000))


class Server:
    """A llama-server started for one stage and stopped by its own PID. Use as a context manager."""

    def __init__(self, model: Path, context: int, binary: str = LLAMA_SERVER, log: Path | None = None) -> None:
        self.model, self.context, self.binary, self.log = model, context, binary, log
        self.port = free_port()
        self.url = f"http://127.0.0.1:{self.port}"
        self.process: subprocess.Popen[bytes] | None = None

    def __enter__(self) -> Server:
        if not self.model.is_file():
            raise ModelError(f"no model file at {self.model}")
        out = open(self.log, "wb") if self.log else subprocess.DEVNULL  # noqa: SIM115 - closed by the child's exit
        self.process = subprocess.Popen([self.binary, "-m", str(self.model), "--host", "127.0.0.1", "--port", str(self.port), "-c", str(self.context),
                                         "-np", "1", "--jinja", "-ngl", "99", "--no-webui"], stdout=out, stderr=subprocess.STDOUT)
        deadline = time.monotonic() + 600
        while time.monotonic() < deadline:
            if self.process.poll() is not None:
                raise ModelError("llama-server exited while starting (see its log)")
            try:
                with urllib.request.urlopen(self.url + "/health", timeout=2) as response:
                    if response.status == 200:
                        return self
            except (urllib.error.URLError, ConnectionError, TimeoutError):
                time.sleep(2)
        self.__exit__()
        raise ModelError("llama-server did not become ready in 10 minutes")

    def __exit__(self, *_exc: object) -> None:
        if self.process and self.process.poll() is None:
            self.process.terminate()
            try:
                self.process.wait(timeout=30)
            except subprocess.TimeoutExpired:
                self.process.kill()
