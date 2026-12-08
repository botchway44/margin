"""The isolation self-test: is this engine safe to run the model's code in?

Margin's promise is that the sandbox and the hidden browser cannot reach this Mac, its network or the chat store.
That was measured once, on OrbStack. Other engines (Docker Desktop, Colima, Rancher, Podman, Margin's own) may
differ, so every engine is tested before it is used, and refused if it fails:

  1. the engine answers
  2. a container on a normal network CAN reach a throwaway listener on this Mac (proof the check can see a leak)
  3. a container on an --internal network cannot reach that listener, this Mac's address, the engine's gateway,
     the special host names, or the public internet; and the listener saw nothing
  4. folders Margin shares with containers (the work folder, the scripts) really show up inside a container

It uses its own network and container names, never the ones the app uses, and removes them. The throwaway
listener is on a random port, never 8123 or 8124.
"""

from __future__ import annotations

import socket
import subprocess
import threading
import uuid
from collections.abc import Callable
from dataclasses import dataclass, field
from pathlib import Path

from .runtime_find import Engine

IMAGE = "python:3.12-slim"
SENTINEL = "margin-share-ok"
HOST_NAMES = ("host.docker.internal", "host.lima.internal", "gateway.docker.internal", "host.containers.internal")
KNOWN_HOST_ADDRESSES = ("192.168.5.2", "192.168.5.1", "0.250.250.254", "192.168.215.1", "192.168.65.254", "172.17.0.1")
PUBLIC = ("1.1.1.1:443", "8.8.8.8:53")
# runs inside the container: tries every target on the Mac's listener port, prints REACHED <target> for each success
PROBE = (
    "import socket,sys\n"
    "port=int(sys.argv[1])\n"
    "for t in sys.argv[2].split(','):\n"
    "    h,_,p=t.partition(':')\n"
    "    try:\n"
    "        socket.create_connection((h,int(p) if p else port),timeout=3).close(); print('REACHED',t)\n"
    "    except OSError: pass\n"
    "print('DONE')\n"
)


@dataclass
class Check:
    name: str
    ok: bool
    note: str = ""


@dataclass
class SelfTest:
    passed: bool
    message: str
    checks: list[Check] = field(default_factory=list)


def mac_addresses() -> list[str]:
    """The address this Mac uses to reach the outside (its LAN address), and loopback is left out on purpose."""
    found: list[str] = []
    try:
        with socket.socket(socket.AF_INET, socket.SOCK_DGRAM) as s:
            s.connect(("192.0.2.1", 9))  # no packet is sent; it only asks the system which address it would use
            found.append(s.getsockname()[0])
    except OSError:
        pass
    return found


class _Listener:
    """A throwaway server on this Mac, on every interface, that counts who connects."""

    def __init__(self) -> None:
        self.sock = socket.socket()
        self.sock.bind(("0.0.0.0", 0))  # a random free port: never the store's 8124 or the model's 8123
        self.sock.listen(32)
        self.port = self.sock.getsockname()[1]
        self.hits = 0
        threading.Thread(target=self._serve, daemon=True).start()

    def _serve(self) -> None:
        while True:
            try:
                conn, _ = self.sock.accept()
            except OSError:
                return
            self.hits += 1
            conn.close()

    def close(self) -> None:
        self.sock.close()


def run_selftest(engine: Engine, shared: list[Path], on_step: Callable[[str], None] | None = None, prefix: str = "margin-selftest") -> SelfTest:
    env = engine.env()
    network = f"{prefix}-net-{uuid.uuid4().hex[:6]}"
    checks: list[Check] = []

    def docker(*args: str, timeout: float = 60) -> subprocess.CompletedProcess[str]:
        try:
            return subprocess.run([engine.docker, *args], capture_output=True, text=True, timeout=timeout, check=False, env=env)
        except (OSError, subprocess.TimeoutExpired) as error:
            return subprocess.CompletedProcess(args, 1, "", str(error))

    def step(label: str) -> None:
        if on_step:
            on_step(label)

    def fail(message: str) -> SelfTest:
        return SelfTest(False, message, checks)

    step("Asking the engine to answer")
    answer = docker("info", "--format", "{{.ServerVersion}}", timeout=15)
    checks.append(Check("engine answers", answer.returncode == 0, answer.stderr.strip()[:200]))
    if answer.returncode != 0:
        return fail("The engine did not answer. Start it, then press Check again.")
    if docker("image", "inspect", IMAGE).returncode != 0:
        step("Fetching the small test image (once)")
        pulled = docker("pull", IMAGE, timeout=900)
        if pulled.returncode != 0:
            checks.append(Check("test image", False, pulled.stderr.strip()[:200]))
            return fail("The engine could not fetch the small test image. Check the internet connection, then press Check again.")

    listener = _Listener()
    sentinels: list[Path] = []
    try:
        gateway = docker("network", "inspect", "bridge", "--format", "{{range .IPAM.Config}}{{.Gateway}} {{end}}").stdout.split()
        targets = ",".join([*(f"{n}" for n in HOST_NAMES), *mac_addresses(), *gateway, *KNOWN_HOST_ADDRESSES, *PUBLIC])

        def probe(net: str) -> list[str]:
            done = docker("run", "--rm", "--network", net, "--cap-drop", "ALL", "--security-opt", "no-new-privileges", "--memory", "128m",
                          IMAGE, "python3", "-c", PROBE, str(listener.port), targets, timeout=120)
            return [line.split(" ", 1)[1] for line in done.stdout.splitlines() if line.startswith("REACHED ")] if "DONE" in done.stdout else ["(the probe did not finish)"]

        step("Checking the test can see a leak")
        control = probe("bridge")
        sees_leak = any(t not in PUBLIC and not t.startswith("(") for t in control) and listener.hits > 0
        checks.append(Check("the check can see a leak", sees_leak, ", ".join(control)))
        if not sees_leak:
            return fail("The isolation of this engine could not be checked: a test connection from an ordinary container to this Mac did not get through, so the check could not prove anything. It was not turned on. Check that nothing blocks local connections, then press Check again.")

        step("Checking the sandbox network cannot reach this Mac")
        before = listener.hits
        created = docker("network", "create", "--internal", network)
        if created.returncode != 0:
            checks.append(Check("internal network cannot reach this Mac", False, created.stderr.strip()[:200]))
            return fail("The engine would not make the closed network the sandbox needs. It was not turned on.")
        reached = probe(network)
        leaked = listener.hits > before or bool(reached)
        checks.append(Check("internal network cannot reach this Mac", not leaked, ", ".join(reached)))
        if leaked:
            return fail(f"On this engine the sandbox network can reach this Mac ({', '.join(reached) or 'the test listener'}). The model's code could reach your files and apps, so the sandbox is not turned on. Use another engine, or Margin's own.")

        step("Checking shared folders")
        mounts: list[str] = []
        for i, folder in enumerate(shared):
            folder.mkdir(parents=True, exist_ok=True)
            marker = folder / f"selftest-{uuid.uuid4().hex[:8]}"
            marker.write_text(SENTINEL, encoding="utf-8")
            sentinels.append(marker)
            mounts += ["-v", f"{folder}:/probe/{i}:ro"]
        if shared:
            shown = docker("run", "--rm", *mounts, "--network", network, IMAGE, "sh", "-c", f"cat {' '.join(f'/probe/{i}/{m.name}' for i, m in enumerate(sentinels))}").stdout
            shared_ok = shown.count(SENTINEL) == len(sentinels)
            checks.append(Check("shared folders are shared", shared_ok))
            if not shared_ok:
                return fail("This engine cannot see the folders Margin shares with it (the sandbox's work folder). It would run with empty folders and lose your files. Share your home folder with the engine in its settings, then press Check again.")
        else:
            checks.append(Check("shared folders are shared", True))
        return SelfTest(True, "This engine keeps the sandbox away from your Mac.", checks)
    finally:
        listener.close()
        for marker in sentinels:
            marker.unlink(missing_ok=True)
        docker("network", "rm", network)
