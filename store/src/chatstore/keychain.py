"""Where secrets live: the macOS Keychain (through the `security` command), or memory.

The Keychain is the only place a Google refresh token is kept, so a scheduled job can use it with the app closed and no
token is ever written to a plain file. Nothing here prints or logs a value. Tests (and any machine without `security`)
use MemoryKeychain: a dict that is gone when the process ends, never a file.

`security -i` reads its commands from stdin, so a value is never on the command line (where `ps` could show it); values
are passed as hex for the same reason (no quoting to get wrong).
"""

from __future__ import annotations

import os
import re
import shutil
import subprocess
import threading
from typing import Protocol

SAFE = re.compile(r"^[A-Za-z0-9._@+\-]{1,254}$")  # a service or account name: nothing a command line could misread


class KeychainError(RuntimeError):
    pass


class Keychain(Protocol):
    def get(self, service: str, account: str) -> str | None: ...
    def set(self, service: str, account: str, value: str) -> None: ...
    def delete(self, service: str, account: str) -> None: ...


def _check(*names: str) -> None:
    for name in names:
        if not SAFE.match(name):
            raise KeychainError("that name has characters the Keychain layer does not accept")


class MemoryKeychain:
    def __init__(self) -> None:
        self._items: dict[tuple[str, str], str] = {}
        self._lock = threading.Lock()

    def get(self, service: str, account: str) -> str | None:
        with self._lock:
            return self._items.get((service, account))

    def set(self, service: str, account: str, value: str) -> None:
        with self._lock:
            self._items[(service, account)] = value

    def delete(self, service: str, account: str) -> None:
        with self._lock:
            self._items.pop((service, account), None)


class SecurityKeychain:
    """The login keychain, through /usr/bin/security."""

    def __init__(self, binary: str = "/usr/bin/security", timeout: float = 15.0) -> None:
        self.binary = binary
        self.timeout = timeout

    @staticmethod
    def available(binary: str = "/usr/bin/security") -> bool:
        return shutil.which(binary) is not None

    def _run(self, args: list[str], stdin: str | None = None) -> subprocess.CompletedProcess[str]:
        try:
            return subprocess.run([self.binary, *args], input=stdin, capture_output=True, text=True, timeout=self.timeout, check=False)
        except (OSError, subprocess.TimeoutExpired) as error:
            raise KeychainError(f"the Keychain did not answer ({type(error).__name__})") from error

    def get(self, service: str, account: str) -> str | None:
        _check(service, account)
        done = self._run(["find-generic-password", "-s", service, "-a", account, "-w"])
        if done.returncode == 44:  # errSecItemNotFound
            return None
        if done.returncode != 0:
            raise KeychainError(f"the Keychain refused (code {done.returncode})")
        out = done.stdout.rstrip("\n")
        if out and re.fullmatch(r"[0-9a-f]+", out) and len(out) % 2 == 0 and not out.startswith("{"):
            try:  # `security` prints a value with unprintable bytes as hex
                return bytes.fromhex(out).decode()
            except (ValueError, UnicodeDecodeError):
                return out
        return out

    def set(self, service: str, account: str, value: str) -> None:
        _check(service, account)
        line = f"add-generic-password -U -s {service} -a {account} -X {value.encode().hex()}\n"
        done = self._run(["-i"], stdin=line)
        if done.returncode != 0 or "error" in done.stderr.lower():
            raise KeychainError(f"the Keychain refused to save (code {done.returncode})")

    def delete(self, service: str, account: str) -> None:
        _check(service, account)
        done = self._run(["delete-generic-password", "-s", service, "-a", account])
        if done.returncode not in (0, 44):
            raise KeychainError(f"the Keychain refused to delete (code {done.returncode})")


def default_keychain() -> Keychain:
    """The macOS Keychain where `security` exists, else memory. MARGIN_KEYCHAIN (a throwaway store in tests) overrides it:
    only the exact value `security` asks for the real one; ANY other value, even a typo, fails closed to memory."""
    choice = os.environ.get("MARGIN_KEYCHAIN")
    if choice is not None and choice != "security":
        return MemoryKeychain()
    return SecurityKeychain() if SecurityKeychain.available() else MemoryKeychain()
