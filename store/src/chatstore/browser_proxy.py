"""The hidden browser's own egress proxy (board C-422 Slice 3, docs/plans/local-access.md D5, D7, D8, D11).

The sandbox machine keeps the strict shared proxy (public addresses only). The hidden browser used to share it; with "Let the browsers open local addresses" it needs a
proxy that may also reach local things, so it gets a second container beside the first, `<prefix>-browser-proxy`:

    [ browser ] --(internal network, alias browser-proxy)--> [ browser proxy ] --bridge--> internet, the LAN, and this Mac (host-gateway: `margin-mac`)

- Loopback is translated to the host-gateway address, because a container's own 127.0.0.1 is itself. Docker's `host-gateway` on OrbStack reaches services bound to the Mac's
  127.0.0.1 as well as 0.0.0.0 (tested on OrbStack: see the PR); on Docker Desktop it is `host.docker.internal`, which behaves the same way. Margin's own ports are refused
  there too (they are in the mirror, and on OrbStack `0.250.250.254:8124` IS the store).
- It reads the switch live from the mirror FOLDER (never one file: an atomic rename swaps the inode under a single-file mount), mounted read-only.
- Only a client that sends the SECRET (the Basic-auth password) may reach local addresses. The browser's chat contexts send it; its scheduled jobs' contexts and the
  sandbox machine (which is on the same internal network and can see this proxy) send none, so they get the strict, public-only behaviour (D7).
- The secret lives in files only the store reads (0600, in the sandbox home) and is given to the containers with `--env-file`, never `-e VALUE`, so it is not in a process list. It IS in the two
  containers' environment (`docker inspect` shows it to anyone who can run docker: the sockets switch, documented in SECURITY.md); a test checks it is nowhere else (not a command line, label or mount).
- The secret never reaches a public page: the browser's MAIN context sends none. Only a tab the model opened on a local address has a context of its own that sends it (headless_daemon.py). A container carries a
  label with a hash of its own settings; a store that finds an older container recreates it (the browser's tabs do not survive that, once).
"""

from __future__ import annotations

import hashlib
import os
import secrets
from pathlib import Path

GATEWAY = "margin-mac"  # the name Docker's `host-gateway` is given inside the proxy
ALIAS = "browser-proxy"
PORT = 3128
LABEL = "margin.config"


class BrowserProxy:
    def __init__(self, home: Path, local_dir: Path, name: str, image: str, proxy_script: Path) -> None:
        self.home, self.local_dir, self.name, self.image = home, local_dir, name, image
        self.proxy_script = proxy_script
        self.local_rules = proxy_script.with_name("egress_local.py")
        self.url = f"http://{ALIAS}:{PORT}"

    # -- the secret: made once, kept in two 0600 files ------------------------------------------------------------------------------------------------------
    def _secret(self) -> str:
        path = self.home / "browser-proxy-secret"
        try:
            text = path.read_text().strip()
        except OSError:
            text = ""
        if len(text) >= 32:
            return text
        self.home.mkdir(parents=True, exist_ok=True)
        text = secrets.token_urlsafe(32)
        self._write(path, text + "\n")
        return text

    @staticmethod
    def _write(path: Path, text: str) -> None:
        tmp = path.with_name(path.name + ".tmp")
        fd = os.open(tmp, os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600)
        with os.fdopen(fd, "w") as f:
            f.write(text)
        os.replace(tmp, path)

    def env_files(self) -> tuple[Path, Path]:
        """(the proxy's, the browser's) env files, written fresh: the secret under the name each side reads it by."""
        secret = self._secret()
        proxy, browser = self.home / "browser-proxy.env", self.home / "browser.env"
        self._write(proxy, f"PROXY_LOCAL_SECRET={secret}\n")
        self._write(browser, f"PROXY_CHAT_SECRET={secret}\n")
        return proxy, browser

    # -- the container ---------------------------------------------------------------------------------------------------------------------------------------
    def command(self, proxy_env: Path, mode: str) -> list[str]:
        return [
            "run", "-d", "--name", self.name, "--network", "bridge", "--add-host", f"{GATEWAY}:host-gateway",
            "--memory", "256m", "--pids-limit", "128", "--cap-drop", "ALL", "--security-opt", "no-new-privileges",
            "--label", f"{LABEL}={self.tag(mode)}", "--env-file", str(proxy_env),
            "-e", f"PROXY_MODE={mode}", "-e", f"PROXY_GATEWAY={GATEWAY}", "-e", "PROXY_LOCAL_DIR=/local-access",
            "-v", f"{self.proxy_script}:/proxy.py:ro", "-v", f"{self.local_rules}:/egress_local.py:ro", "-v", f"{self.local_dir}:/local-access:ro",
            self.image, "python3", "/proxy.py",
        ]

    def tag(self, mode: str) -> str:
        """A short hash of what this container is made of (not the secret): a container made another way is replaced."""
        parts = [mode, str(self.proxy_script), str(self.local_dir), self.image, GATEWAY, "v1"]
        return hashlib.sha256("|".join(parts).encode()).hexdigest()[:16]

    def browser_tag(self, files: Path) -> str:
        """The same for the browser container, which now mounts the mirror and the address rules and uses this proxy."""
        return hashlib.sha256("|".join([str(files), str(self.local_dir), str(self.local_rules), ALIAS, "v1"]).encode()).hexdigest()[:16]
