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
from .browser_proxy import ALIAS, LABEL, BrowserProxy
from .sandbox import IMAGE, Sandbox, SandboxError

BROWSER_IMAGE = "mcr.microsoft.com/playwright/python:v1.49.0-noble"
PLAYWRIGHT_PIN = "playwright==1.49.0"  # must match the Chromium in the image
AGENT_DIR = "/opt/agent"
ACTIONS = {"open", "tabs", "snapshot", "screenshot", "click", "type", "select", "press", "scroll", "back", "eval", "close", "end", "click_at", "type_text", "goto", "forward", "reload", "wait", "find", "hover"}
CALL_TIMEOUT = 150


class HeadlessBrowser:
    def __init__(self, sandbox: Sandbox, files: Path | None = None, local_dir: Path | None = None) -> None:
        """`local_dir`: the mirror folder (local_access.py). With it the browser gets its own proxy that may reach local addresses while "Let the browsers open local addresses" is on
        (browser_proxy.py); without it the browser keeps the sandbox's strict shared proxy, as before."""
        self.sandbox = sandbox
        self.name = f"{sandbox.sandbox_name}-browser"
        # browser/ in the repository: headless_daemon.py and page_script.js
        self.files = files or Path(__file__).resolve().parents[3] / "browser"
        self.proxy = BrowserProxy(sandbox.home, local_dir, f"{self.name}-proxy", IMAGE, sandbox.proxy_script) if local_dir is not None else None
        self._lock = threading.Lock()
        self.last_used = 0.0

    def container_command(self, browser_env: Path | None = None) -> list[str]:
        url = self.proxy.url if self.proxy is not None else "http://proxy:3128"
        tool_url = url.replace("://", "://job:job@") if self.proxy is not None else url  # pip and the like send credentials with no secret: the strict, public-only proxy
        env = [x for k in ("HTTP_PROXY", "HTTPS_PROXY", "http_proxy", "https_proxy") for x in ("-e", f"{k}={tool_url}")]
        local = (
            ["--label", f"{LABEL}={self.proxy.browser_tag(self.files)}", "--env-file", str(browser_env), "-e", "LOCAL_DIR=/local-access",
             "-v", f"{self.proxy.local_dir}:/local-access:ro", "-v", f"{self.proxy.local_rules}:/opt/egress/egress_local.py:ro"]
            if self.proxy is not None and browser_env is not None else []
        )
        return [
            "run", "-d", "--name", self.name, "--network", self.sandbox.network_name,
            "--memory", "2g", "--memory-swap", "2g", "--cpus", "2", "--pids-limit", "512", "--shm-size", "1g",
            "--cap-drop", "ALL", "--security-opt", "no-new-privileges",
            "-v", f"{self.files}:{AGENT_DIR}:ro",
            *local, *env, "-e", f"PROXY_URL={url}", "-e", f"NO_PROXY=localhost,127.0.0.1,proxy,{ALIAS}",
            BROWSER_IMAGE, "sleep", "infinity",
        ]

    def _label(self, name: str) -> str:
        done = self.sandbox._docker("inspect", "--format", "{{index .Config.Labels \"" + LABEL + "\"}}", name, check=False)
        return done.stdout.strip() if done.returncode == 0 else ""

    def _ensure_browser_proxy(self) -> Path | None:
        """Start the browser's own proxy container (browser_proxy.py) and return the browser's env file; None when the browser uses the shared proxy."""
        proxy = self.proxy
        if proxy is None:
            return None
        proxy.local_dir.mkdir(parents=True, exist_ok=True)
        proxy_env, browser_env = proxy.env_files()
        mode = self.sandbox.mode()
        state = self.sandbox._state(proxy.name)
        if state is not None and self._label(proxy.name) != proxy.tag(mode):
            self.sandbox._docker("rm", "-f", proxy.name, check=False)
            state = None
        if state is None:
            self.sandbox._docker(*proxy.command(proxy_env, mode), timeout=300)
            self.sandbox._docker("network", "connect", "--alias", ALIAS, self.sandbox.network_name, proxy.name)
        elif state != "running":
            self.sandbox._docker("start", proxy.name)
        return browser_env

    def _daemon_alive(self) -> bool:
        # a socket file outlives its daemon when the container is stopped and started again, so ask the daemon itself
        done = self.sandbox._docker("exec", self.name, "python3", f"{AGENT_DIR}/headless_daemon.py", "ping", check=False)
        return done.returncode == 0

    def ensure_up(self) -> None:
        with self._lock:
            self.sandbox.ensure_network_and_proxy()
            browser_env = self._ensure_browser_proxy()
            state = self.sandbox._state(self.name)
            if state is not None and self.proxy is not None and self._label(self.name) != self.proxy.browser_tag(self.files):
                self.sandbox._docker("rm", "-f", self.name, check=False)  # made before the browser had its own proxy: made again with it (its tabs go, once)
                state = None
            if state is None:
                self.sandbox._docker(*self.container_command(browser_env), timeout=600)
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

    def _stop_containers(self) -> None:
        """Stop (not remove) the browser and, when it has one, its own proxy."""
        for name in (self.name, *([self.proxy.name] if self.proxy is not None else [])):
            if self.sandbox._state(name) == "running":
                self.sandbox._docker("stop", "-t", "3", name, check=False)

    def stop_idle(self, idle_seconds: float) -> bool:
        if self.last_used and time.time() - self.last_used > idle_seconds and self.sandbox.docker_up():
            self._stop_containers()
            self.last_used = 0.0
            return True
        return False

    def stop(self) -> None:
        """Stop (not remove) the browser container now: the store is quitting, nothing may be left running."""
        try:
            if self.sandbox.docker_up():
                self._stop_containers()
        except Exception:  # noqa: BLE001  quitting must not fail on a docker hiccup
            pass
        self.last_used = 0.0

    def reset(self) -> None:
        if self.sandbox.docker_up():
            self.sandbox._docker("rm", "-f", self.name, check=False)
