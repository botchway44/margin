"""A machine the model can do anything in, without being able to reach yours.

    [ sandbox ] --(internal network: no route out, not to the internet, not to this Mac)--> [ proxy ] --> internet
    the sandbox runs `pip install`, `git clone`, python, node, anything. It can only talk through the proxy.

The proxy (egress_proxy.py) refuses every destination that is not a public internet address, and by default
every site that is not a package source. It runs in its own container on the internal network AND a normal
one; the sandbox is only on the internal one. Measured on OrbStack (docs/probes in the README): a container on
a normal network reaches this Mac's chat store at 0.250.250.254:8124; on an internal network it cannot.

The sandbox container: root inside (so apt and pip work), but no capabilities beyond what apt needs, no new
privileges, 2 GB of memory, 2 CPUs, at most 512 processes, and exactly one folder shared with the Mac
(~/.llama-ui-lab/sandbox/work, as /work). Nothing else of the Mac is mounted. `reset` throws the machine
away and starts a fresh one (the shared folder stays). Idle machines are stopped, not removed.

Every command runs with a time limit that kills it, and its output is cut to a size a model can read.
"""

from __future__ import annotations

import json
import shutil
import subprocess
import threading
import time
from pathlib import Path

NETWORK = "llama-sandbox-net"
SANDBOX = "llama-sandbox"
PROXY = "llama-sandbox-proxy"
IMAGE = "python:3.12-slim"
PROXY_URL = "http://proxy:3128"
DEFAULT_TIMEOUT = 120
MAX_TIMEOUT = 900
MAX_OUTPUT_CHARS = 20_000
CAPS_FOR_APT = ("CHOWN", "DAC_OVERRIDE", "FOWNER", "SETGID", "SETUID")
MODES = ("allowlist", "open")


class SandboxError(Exception):
    """The sandbox could not be used (Docker is not running, a container would not start)."""


def cut_output(text: str, limit: int = MAX_OUTPUT_CHARS) -> str:
    """Keep the start and the end of long output: the end is usually where the error is."""
    if len(text) <= limit:
        return text
    head, tail = limit * 2 // 5, limit * 3 // 5
    return f"{text[:head]}\n[... {len(text) - head - tail} characters left out ...]\n{text[-tail:]}"


class Sandbox:
    def __init__(self, home: Path, docker: str | None = None, proxy_script: Path | None = None, prefix: str = "llama-sandbox") -> None:
        # the prefix names the network and the containers: tests use their own, never the real ones
        self.network_name, self.sandbox_name, self.proxy_name = f"{prefix}-net", prefix, f"{prefix}-proxy"
        self.home = home  # ~/.llama-ui-lab/sandbox
        self.work = home / "work"
        self.config_path = home / "config.json"
        self.docker = docker or shutil.which("docker") or "docker"
        self.proxy_script = proxy_script or Path(__file__).with_name("egress_proxy.py")
        self._lock = threading.Lock()
        self.last_used = 0.0

    # -- docker --------------------------------------------------------------------------------------
    def _docker(self, *args: str, timeout: float = 60, check: bool = True) -> subprocess.CompletedProcess[str]:
        try:
            done = subprocess.run([self.docker, *args], capture_output=True, text=True, timeout=timeout, check=False)
        except FileNotFoundError as error:
            raise SandboxError("the docker command was not found: install OrbStack or Docker") from error
        except subprocess.TimeoutExpired as error:
            raise SandboxError(f"docker {args[0]} took more than {timeout:.0f}s") from error
        if check and done.returncode != 0:
            raise SandboxError(f"docker {' '.join(args[:2])} failed: {(done.stderr or done.stdout).strip()[:300]}")
        return done

    def docker_up(self) -> bool:
        try:
            return self._docker("info", "--format", "{{.ServerVersion}}", timeout=8, check=False).returncode == 0
        except SandboxError:
            return False

    def _state(self, name: str) -> str | None:
        """'running', 'exited', ... or None when there is no such container."""
        done = self._docker("inspect", "--format", "{{.State.Status}}", name, check=False)
        return done.stdout.strip() if done.returncode == 0 else None

    # -- the saved mode ------------------------------------------------------------------------------
    def mode(self) -> str:
        try:
            mode = json.loads(self.config_path.read_text(encoding="utf-8")).get("mode")
        except (OSError, json.JSONDecodeError):
            mode = None
        return mode if mode in MODES else "allowlist"

    def set_mode(self, mode: str) -> str:
        if mode not in MODES:
            raise ValueError(f"mode must be one of {MODES}")
        self.home.mkdir(parents=True, exist_ok=True)
        self.config_path.write_text(json.dumps({"mode": mode}), encoding="utf-8")
        if self.docker_up() and self._state(self.proxy_name):
            self._docker("rm", "-f", self.proxy_name)  # the next command starts it with the new mode
        return mode

    # -- the commands that make the machine (kept as plain lists so a test can read them) ----------------
    def network_command(self) -> list[str]:
        return ["network", "create", "--internal", self.network_name]

    def proxy_command(self) -> list[str]:
        return [
            "run", "-d", "--name", self.proxy_name, "--network", "bridge",
            "--memory", "256m", "--pids-limit", "128", "--cap-drop", "ALL", "--security-opt", "no-new-privileges",
            "-e", f"PROXY_MODE={self.mode()}",
            "-v", f"{self.proxy_script}:/proxy.py:ro",
            IMAGE, "python3", "/proxy.py",
        ]

    def sandbox_command(self) -> list[str]:
        caps = [x for cap in CAPS_FOR_APT for x in ("--cap-add", cap)]
        env = [x for k in ("HTTP_PROXY", "HTTPS_PROXY", "http_proxy", "https_proxy") for x in ("-e", f"{k}={PROXY_URL}")]
        return [
            "run", "-d", "--name", self.sandbox_name, "--network", self.network_name,
            "--memory", "2g", "--memory-swap", "2g", "--cpus", "2", "--pids-limit", "512",
            "--cap-drop", "ALL", *caps, "--security-opt", "no-new-privileges",
            "-v", f"{self.work}:/work", "-w", "/work",
            *env, "-e", "NO_PROXY=localhost,127.0.0.1,proxy", "-e", "PIP_DISABLE_PIP_VERSION_CHECK=1",
            IMAGE, "sleep", "infinity",
        ]

    # -- bring it up ---------------------------------------------------------------------------------
    def ensure_up(self) -> None:
        with self._lock:
            if not self.docker_up():
                raise SandboxError("Docker is not running. Start OrbStack (open -a OrbStack) and try again.")
            self.work.mkdir(parents=True, exist_ok=True)
            if self._docker("network", "inspect", self.network_name, check=False).returncode != 0:
                self._docker(*self.network_command())
            if self._state(self.proxy_name) is None:
                self._docker(*self.proxy_command(), timeout=300)  # may pull the image the first time
                self._docker("network", "connect", "--alias", "proxy", self.network_name, self.proxy_name)
            elif self._state(self.proxy_name) != "running":
                self._docker("start", self.proxy_name)
            if self._state(self.sandbox_name) is None:
                self._docker(*self.sandbox_command(), timeout=300)
            elif self._state(self.sandbox_name) != "running":
                self._docker("start", self.sandbox_name)
            self.last_used = time.time()

    # -- use it --------------------------------------------------------------------------------------
    def run(self, command: str, timeout: int = DEFAULT_TIMEOUT) -> dict:
        if not isinstance(command, str) or not command.strip():
            raise ValueError("command is empty")
        timeout = max(1, min(int(timeout), MAX_TIMEOUT))
        self.ensure_up()
        started = time.monotonic()
        try:
            done = subprocess.run(
                [self.docker, "exec", "-w", "/work", self.sandbox_name, "timeout", "-s", "KILL", str(timeout), "sh", "-c", command],
                capture_output=True, text=True, timeout=timeout + 15, check=False,
            )
        except subprocess.TimeoutExpired:
            return {"exitCode": None, "timedOut": True, "output": f"[the command did not finish in {timeout} seconds and was stopped]", "seconds": timeout}
        self.last_used = time.time()
        output = (done.stdout or "") + (("\n" if done.stdout and done.stderr else "") + done.stderr if done.stderr else "")
        timed_out = done.returncode in (137, 124) and time.monotonic() - started >= timeout - 1
        if timed_out:
            output += f"\n[stopped after {timeout} seconds]"
        return {"exitCode": done.returncode, "timedOut": timed_out, "output": cut_output(output) or "(no output)", "seconds": round(time.monotonic() - started, 1)}

    def reset(self) -> None:
        """A fresh machine. Files in /work stay."""
        if self.docker_up():
            self._docker("rm", "-f", self.sandbox_name, check=False)

    def stop_idle(self, idle_seconds: float) -> bool:
        """Stop (not remove) the machine and its proxy when nobody has used them for a while."""
        if self.last_used and time.time() - self.last_used > idle_seconds and self.docker_up():
            for name in (self.sandbox_name, self.proxy_name):
                if self._state(name) == "running":
                    self._docker("stop", "-t", "3", name, check=False)
            self.last_used = 0.0
            return True
        return False

    def denied(self, tail: int = 40) -> list[str]:
        """What the proxy refused lately."""
        if not self.docker_up() or self._state(self.proxy_name) is None:
            return []
        done = self._docker("logs", "--tail", "400", self.proxy_name, check=False)
        lines = [l for l in (done.stdout + done.stderr).splitlines() if l.startswith("DENY")]
        return lines[-tail:]

    def status(self) -> dict:
        up = self.docker_up()
        return {
            "dockerUp": up,
            "sandbox": self._state(self.sandbox_name) if up else None,
            "proxy": self._state(self.proxy_name) if up else None,
            "mode": self.mode(),
            "workFolder": str(self.work),
        }
