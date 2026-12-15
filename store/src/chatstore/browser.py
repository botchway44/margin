"""The headless browser: a Chromium the model can drive without a window, for work that needs no watching.

It is a second container next to the sandbox (same internal network, same egress proxy, so exactly the
sandbox's internet and the same refusal of private addresses). The browser itself is browser/headless_daemon.py,
which keeps Chromium open between calls (so tabs and logins survive from one tool call to the next).
The store talks to it with `docker exec`: the internal network has no published ports, which is the point.

The container starts on first use and is stopped (not removed) after 30 idle minutes, like the sandbox.
The visible, in-app browser is a different thing: desktop/browser.js in the Electron app.
"""

from __future__ import annotations

import json
import subprocess
import threading
import time
from pathlib import Path

from . import sourcelog
from .sandbox import Sandbox, SandboxError

BROWSER_IMAGE = "mcr.microsoft.com/playwright/python:v1.49.0-noble"
PLAYWRIGHT_PIN = "playwright==1.49.0"  # must match the Chromium in the image
AGENT_DIR = "/opt/agent"
ACTIONS = {"open", "tabs", "snapshot", "screenshot", "click", "type", "select", "press", "scroll", "back", "eval", "close", "end", "click_at", "type_text", "goto", "forward", "reload", "wait", "find", "hover"}
CALL_TIMEOUT = 150


class HeadlessBrowser:
    def __init__(self, sandbox: Sandbox, files: Path | None = None) -> None:
        self.sandbox = sandbox
        self.name = f"{sandbox.sandbox_name}-browser"
        # browser/ in the repository: headless_daemon.py and page_script.js
        self.files = files or Path(__file__).resolve().parents[3] / "browser"
        self._lock = threading.Lock()
        self.last_used = 0.0

    def container_command(self) -> list[str]:
        env = [x for k in ("HTTP_PROXY", "HTTPS_PROXY", "http_proxy", "https_proxy") for x in ("-e", f"{k}=http://proxy:3128")]
        return [
            "run", "-d", "--name", self.name, "--network", self.sandbox.network_name,
            "--memory", "2g", "--memory-swap", "2g", "--cpus", "2", "--pids-limit", "512", "--shm-size", "1g",
            "--cap-drop", "ALL", "--security-opt", "no-new-privileges",
            "-v", f"{self.files}:{AGENT_DIR}:ro",
            *env, "-e", "PROXY_URL=http://proxy:3128", "-e", "NO_PROXY=localhost,127.0.0.1,proxy",
            BROWSER_IMAGE, "sleep", "infinity",
        ]

    def _daemon_alive(self) -> bool:
        # a socket file outlives its daemon when the container is stopped and started again, so ask the daemon itself
        done = self.sandbox._docker("exec", self.name, "python3", f"{AGENT_DIR}/headless_daemon.py", "ping", check=False)
        return done.returncode == 0

    def ensure_up(self) -> None:
        with self._lock:
            self.sandbox.ensure_network_and_proxy()
            state = self.sandbox._state(self.name)
            if state is None:
                self.sandbox._docker(*self.container_command(), timeout=600)
            elif state != "running":
                self.sandbox._docker("start", self.name)
            # the image carries Chromium but not the Python package that drives it: install it once per container
            if self.sandbox._docker("exec", self.name, "python3", "-c", "import playwright", check=False).returncode != 0:
                self.sandbox._docker("exec", self.name, "pip", "install", "--quiet", "--break-system-packages", PLAYWRIGHT_PIN, timeout=300)
            if not self._daemon_alive():
                self.sandbox._docker("exec", "-d", self.name, "python3", f"{AGENT_DIR}/headless_daemon.py", "serve")
                for _ in range(60):  # Chromium takes a few seconds to start
                    time.sleep(0.5)
                    if self._daemon_alive():
                        break
                else:
                    raise SandboxError("the headless browser did not start in 30 seconds")
            self.last_used = time.time()

    def run(self, request: dict) -> dict:
        if request.get("action") not in ACTIONS:
            raise ValueError(f"action must be one of {sorted(ACTIONS)}")
        began = time.monotonic()
        try:
            done = self._run(request)
        except SandboxError as error:
            sourcelog.write("browser", "call.failed", kind="hidden", action=request.get("action"), reason=str(error)[:120], seconds=time.monotonic() - began)
            raise
        sourcelog.write("browser", "call.finish", kind="hidden", action=request.get("action"), ok=done.get("ok"), seconds=time.monotonic() - began)
        return done

    def _run(self, request: dict) -> dict:
        if request.get("action") == "tabs" and not (self.sandbox.docker_up() and self.sandbox._state(self.name) == "running" and self._daemon_alive()):
            return {"ok": True, "tabs": []}  # listing tabs must not start a browser
        self.ensure_up()
        try:
            done = subprocess.run(
                [self.sandbox.docker, "exec", self.name, "python3", f"{AGENT_DIR}/headless_daemon.py", "call", json.dumps(request)],
                capture_output=True, text=True, timeout=CALL_TIMEOUT, check=False,
            )
        except subprocess.TimeoutExpired as error:
            raise SandboxError(f"the headless browser did not answer in {CALL_TIMEOUT} seconds") from error
        self.last_used = time.time()
        try:
            return json.loads(done.stdout)
        except json.JSONDecodeError as error:
            raise SandboxError(f"the headless browser gave no answer: {(done.stderr or done.stdout).strip()[-300:]}") from error

    def stop_idle(self, idle_seconds: float) -> bool:
        if self.last_used and time.time() - self.last_used > idle_seconds and self.sandbox.docker_up():
            if self.sandbox._state(self.name) == "running":
                self.sandbox._docker("stop", "-t", "3", self.name, check=False)
            self.last_used = 0.0
            return True
        return False

    def stop(self) -> None:
        """Stop (not remove) the browser container now: the store is quitting, nothing may be left running."""
        try:
            if self.sandbox.docker_up() and self.sandbox._state(self.name) == "running":
                self.sandbox._docker("stop", "-t", "3", self.name, check=False)
        except Exception:  # noqa: BLE001  quitting must not fail on a docker hiccup
            pass
        self.last_used = 0.0

    def reset(self) -> None:
        if self.sandbox.docker_up():
            self.sandbox._docker("rm", "-f", self.name, check=False)
