"""A machine the model can do anything in, without being able to reach yours.

    [ sandbox ] --(internal network: no route out, not to the internet, not to this Mac)--> [ proxy ] --> internet
    the sandbox runs `pip install`, `git clone`, python, node, anything. It can only talk through the proxy.

The proxy (egress_proxy.py) refuses every destination that is not a public internet address. In "open" mode
(the default, the user's choice) any public site is reachable; in "allowlist" mode only package sources are. It runs in its own container on the internal network AND a normal
one; the sandbox is only on the internal one. Measured on OrbStack (docs/probes in the README): a container on
a normal network reaches this Mac's chat store at 0.250.250.254:8124; on an internal network it cannot.

The sandbox container: root inside (so apt and pip work), but no capabilities beyond what apt needs, no new
privileges, 2 GB of memory, 2 CPUs, at most 512 processes, and exactly one folder shared with the Mac
(~/.margin/sandbox/work, as /work). Nothing else of the Mac is mounted. `reset` throws the machine
away and starts a fresh one (the shared folder stays). Idle machines are stopped, not removed.

Every command runs with a time limit that kills it, and its output is cut to a size a model can read.
"""

from __future__ import annotations

import json
import shutil
import subprocess
import threading
import time
from datetime import datetime
from pathlib import Path

from . import sourcelog

NETWORK = "llama-sandbox-net"
SANDBOX = "llama-sandbox"
PROXY = "llama-sandbox-proxy"
IMAGE = "python:3.12-slim"
PROXY_URL = "http://proxy:3128"
DEFAULT_TIMEOUT = 120
MAX_TIMEOUT = 900
MAX_OUTPUT_CHARS = 20_000
MAX_LOG_BYTES = 5_000_000
RUNS = "/work/.runs"  # every run's full output is kept here, as NNN.log (and NNN.exit for background jobs)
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
        self.home = home  # ~/.margin/sandbox
        self.work = home / "work"
        self.config_path = home / "config.json"
        self.docker = docker or shutil.which("docker") or "docker"
        self.proxy_script = proxy_script or Path(__file__).with_name("egress_proxy.py")
        self._lock = threading.Lock()
        self._ids = threading.Lock()  # job numbers are handed out one at a time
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

    def _since(self, name: str) -> float | None:
        """When the container last started (epoch seconds), or None when it is not running."""
        done = self._docker("inspect", "--format", "{{.State.Running}} {{.State.StartedAt}}", name, check=False)
        flag, _, stamp = done.stdout.strip().partition(" ")
        if done.returncode != 0 or flag != "true":
            return None
        try:
            return datetime.fromisoformat(stamp[:19] + "+00:00").timestamp()  # "2026-12-08T10:00:00.123456789Z"
        except ValueError:
            return None

    # -- the saved mode ------------------------------------------------------------------------------
    def mode(self) -> str:
        try:
            mode = json.loads(self.config_path.read_text(encoding="utf-8")).get("mode")
        except (OSError, json.JSONDecodeError):
            mode = None
        return mode if mode in MODES else "open"  # the user chose open internet; private addresses stay refused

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
    def ensure_network_and_proxy(self) -> None:
        """The part every container here needs: the internal network and the one proxy that leads out of it.
        The headless browser (browser.py) shares it, so it has exactly the sandbox's internet and no more."""
        if not self.docker_up():
            raise SandboxError("Docker is not running. Start OrbStack (open -a OrbStack) and try again.")
        if self._docker("network", "inspect", self.network_name, check=False).returncode != 0:
            self._docker(*self.network_command())
        if self._state(self.proxy_name) is None:
            self._docker(*self.proxy_command(), timeout=300)  # may pull the image the first time
            self._docker("network", "connect", "--alias", "proxy", self.network_name, self.proxy_name)
        elif self._state(self.proxy_name) != "running":
            self._docker("start", self.proxy_name)
        self.last_used = time.time()

    def ensure_up(self) -> None:
        with self._lock:
            self.ensure_network_and_proxy()
            self.work.mkdir(parents=True, exist_ok=True)
            if self._state(self.sandbox_name) is None:
                self._docker(*self.sandbox_command(), timeout=300)
                sourcelog.write("sandbox", "machine.created", image=IMAGE, mode=self.mode())
            elif self._state(self.sandbox_name) != "running":
                self._docker("start", self.sandbox_name)
                sourcelog.write("sandbox", "machine.started")
            self.last_used = time.time()

    # -- use it --------------------------------------------------------------------------------------
    def _next_id(self) -> int:
        runs = self.work / ".runs"
        runs.mkdir(parents=True, exist_ok=True)
        return max((int(p.stem) for p in runs.glob("*.cmd") if p.stem.isdigit()), default=0) + 1

    def run(self, command: str, timeout: int = DEFAULT_TIMEOUT, background: bool = False) -> dict:
        """Run a command. The full output is always saved to /work/.runs/NNN.log. A foreground run waits and
        returns the output; a background run returns at once with the job number (see check())."""
        if not isinstance(command, str) or not command.strip():
            raise ValueError("command is empty")
        timeout = max(1, min(int(timeout), MAX_TIMEOUT))
        program = sourcelog.program_of(command)  # the log keeps the program's name, never the command's text
        try:
            self.ensure_up()
        except SandboxError as error:
            sourcelog.write("sandbox", "run.failed", program=program, reason=str(error)[:120])
            raise
        with self._ids:
            job = self._next_id()
            name = f"{job:03d}"
            # reserved on the Mac side before anything starts: the number is taken and the job is listed at once.
            # What was run is kept next to its output, so a job can be found again without remembering its number.
            (self.work / ".runs" / f"{name}.cmd").write_text(command[:2000], encoding="utf-8")
            (self.work / ".runs" / f"{name}.log").write_text("", encoding="utf-8")
        log_file = f"{RUNS}/{name}.log"
        started = time.monotonic()
        if background:
            self._docker(
                "exec", "-d", "-w", "/work", "-e", f"SB_CMD={command}", "-e", f"SB_T={timeout}",
                "-e", f"SB_LOG={log_file}", "-e", f"SB_EXIT={RUNS}/{name}.exit", self.sandbox_name,
                "sh", "-c", 'timeout -s KILL "$SB_T" sh -c "$SB_CMD" > "$SB_LOG" 2>&1; echo $? > "$SB_EXIT"',
            )
            self.last_used = time.time()
            sourcelog.write("sandbox", "run.background", job=job, program=program, timeout=timeout)
            return {"job": job, "background": True, "logFile": log_file, "timeoutSeconds": timeout}
        try:
            done = subprocess.run(
                [self.docker, "exec", "-w", "/work", self.sandbox_name, "timeout", "-s", "KILL", str(timeout), "sh", "-c", command],
                capture_output=True, text=True, timeout=timeout + 15, check=False,
            )
        except subprocess.TimeoutExpired:
            (self.work / ".runs" / f"{name}.log").write_text(f"[the command did not finish in {timeout} seconds and was stopped]", encoding="utf-8")
            (self.work / ".runs" / f"{name}.exit").write_text("137\n")
            sourcelog.write("sandbox", "run.finish", job=job, program=program, exit="none", timed_out=True, seconds=timeout)
            return {"job": job, "exitCode": None, "timedOut": True, "output": f"[the command did not finish in {timeout} seconds and was stopped]", "seconds": timeout, "logFile": log_file}
        self.last_used = time.time()
        output = (done.stdout or "") + (("\n" if done.stdout and done.stderr else "") + done.stderr if done.stderr else "")
        timed_out = done.returncode in (137, 124) and time.monotonic() - started >= timeout - 1
        if timed_out:
            output += f"\n[stopped after {timeout} seconds]"
        (self.work / ".runs").mkdir(parents=True, exist_ok=True)
        (self.work / ".runs" / f"{name}.log").write_text(output[:MAX_LOG_BYTES], encoding="utf-8", errors="replace")
        (self.work / ".runs" / f"{name}.exit").write_text(f"{done.returncode}\n")
        sourcelog.write("sandbox", "run.finish", job=job, program=program, exit=done.returncode, timed_out=timed_out, seconds=time.monotonic() - started, chars=len(output))
        return {"job": job, "exitCode": done.returncode, "timedOut": timed_out, "output": cut_output(output) or "(no output)",
                "seconds": round(time.monotonic() - started, 1), "logFile": log_file, "totalChars": len(output)}

    def jobs(self, limit: int = 10) -> dict:
        """The newest jobs with their state and what was run: how the model finds a job it no longer remembers
        (a compaction may have summarized the number away). Reads files only."""
        runs = self.work / ".runs"
        rows = []
        for log in sorted((p for p in runs.glob("*.log") if p.stem.isdigit()), key=lambda p: int(p.stem), reverse=True)[: max(1, min(int(limit), 30))]:
            name = log.stem
            exit_file = runs / f"{name}.exit"
            command = (runs / f"{name}.cmd").read_text(encoding="utf-8", errors="replace")[:120] if (runs / f"{name}.cmd").is_file() else ""
            if exit_file.is_file():
                code = int(exit_file.read_text().strip() or -1)
                state = "finished" if code == 0 else "timed out or killed" if code in (137, 124) else "failed"
            else:
                code, state = None, "running"
            rows.append({"job": int(name), "status": state, "exitCode": code, "command": command, "ageSeconds": int(time.time() - log.stat().st_mtime), "logFile": f"{RUNS}/{name}.log"})
        return {"jobs": rows}

    def check(self, job: int, tail: int = 40) -> dict:
        """How a background job is doing, read from the files it writes: no command is run in the sandbox."""
        if not isinstance(job, int) or job < 1:
            raise ValueError("job must be a number from sandbox_run")
        name = f"{job:03d}"
        log = self.work / ".runs" / f"{name}.log"
        if not log.is_file():
            raise ValueError(f"there is no job {job}")
        text = log.read_text(encoding="utf-8", errors="replace")
        lines = text.splitlines()[-max(1, min(int(tail), 400)):]
        exit_file = self.work / ".runs" / f"{name}.exit"
        if exit_file.is_file():
            code = int(exit_file.read_text().strip() or -1)
            status = "finished" if code == 0 else "timed out or killed" if code in (137, 124) else "failed"
        else:
            status, code = ("running" if self.docker_up() and self._state(self.sandbox_name) == "running" else "stopped (the machine was reset or stopped)"), None
        return {"job": job, "status": status, "exitCode": code, "output": cut_output("\n".join(lines), 6000) or "(no output yet)",
                "totalChars": len(text), "logFile": f"{RUNS}/{name}.log"}

    def reset(self) -> None:
        """A fresh machine. Files in /work stay."""
        if self.docker_up():
            self._docker("rm", "-f", self.sandbox_name, check=False)
        sourcelog.write("sandbox", "machine.reset")

    def stop(self) -> None:
        """Stop (not remove) the machine and its proxy now. Files in /work stay; the next run starts it again."""
        if self.docker_up():
            for name in (self.sandbox_name, self.proxy_name):
                if self._state(name) == "running":
                    self._docker("stop", "-t", "3", name, check=False)
        self.last_used = 0.0
        sourcelog.write("sandbox", "machine.stop")

    def start(self) -> None:
        """Start the machine and its proxy now (they also start by themselves on the first command)."""
        self.ensure_up()

    def stop_idle(self, idle_seconds: float) -> bool:
        """Stop (not remove) the machine and its proxy when nobody has used them for a while."""
        if self.last_used and time.time() - self.last_used > idle_seconds and self.docker_up():
            for name in (self.sandbox_name, self.proxy_name):
                if self._state(name) == "running":
                    self._docker("stop", "-t", "3", name, check=False)
            self.last_used = 0.0
            sourcelog.write("sandbox", "machine.stop_idle", idle_seconds=int(idle_seconds))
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
            "since": self._since(self.sandbox_name) if up else None,
            "mode": self.mode(),
            "workFolder": str(self.work),
        }
