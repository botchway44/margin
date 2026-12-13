"""Who may approve a scheduled job. Only the desktop app's key, and that key never leaves the desktop app.

The model has a shell on this Mac (when the person allows it), so a file it could edit or a request it could send
cannot be the approval. Instead:

  * The desktop app makes an Ed25519 key pair. The private half stays inside the app (kept encrypted with the
    macOS Keychain). The store keeps only the PUBLIC half, in approver.json.
  * To approve a job the app shows a native macOS dialog with the job's real text. If the person clicks Approve, the
    app signs "this job id + this fingerprint (name, prompt, schedule)" and sends the signature.
  * The same key approves a prepared change (`change v1:<id>:<digest>`, changes.py), with its own message prefix.
  * The store runs a job only if its approval signature verifies against the public key. Editing jobs.json, or calling
    the API, cannot make one: there is no signature to copy and no key to read.

The public key is set once (the first time the app starts). Replacing it needs a signature from the current key.
Until a key is set, nothing can be approved and nothing runs.

If the current key's private half is gone (the app's folder was renamed or wiped), the app can ask for a replacement
with no signature from it, and only like this: a fresh one-time nonce from challenge(), a proof signed by the NEW key
over that nonce (so the key is the app's and the request is fresh), and a yes from the person in a native dialog the
store itself shows (approval_confirm.py). Replacing the key makes every earlier approval stop counting, so every task
needs approving again. The routes refuse any request that comes from a web page.
"""

from __future__ import annotations

import json
import os
import re
import secrets
import subprocess
import threading
import time
from collections.abc import Callable
from pathlib import Path

from . import ed25519
from .approval_confirm import native_confirm

HEX_KEY = re.compile(r"^[0-9a-f]{64}$")
HEX_SIG = re.compile(r"^[0-9a-f]{128}$")
NONCE = re.compile(r"^[0-9a-f]{32}$")
CHALLENGE_SECONDS = 120
ASK_WINDOW_SECONDS = 600
ASKS_PER_WINDOW = 3


class ApprovalError(ValueError):
    """The key or signature was refused."""


def approve_message(job_id: str, fingerprint: str) -> bytes:
    return f"llama-ui-lab approve v1:{job_id}:{fingerprint}".encode()


def change_message(change_id: str, digest: str) -> bytes:
    """What the desktop app signs to approve one prepared change (changes.py). A different prefix from a job approval, so neither signature can stand in for the other."""
    return f"llama-ui-lab change v1:{change_id}:{digest}".encode()


def replace_message(new_public: str) -> bytes:
    return f"llama-ui-lab replace-key v1:{new_public}".encode()


def confirm_message(nonce: str, new_public: str) -> bytes:
    return f"llama-ui-lab replace-confirm v1:{nonce}:{new_public}".encode()


class Approver:
    def __init__(self, file: Path, confirmer: Callable[[], bool] = native_confirm, clock: Callable[[], float] = time.monotonic) -> None:
        self.file = file
        self._lock = threading.Lock()
        self._confirmer = confirmer
        self._clock = clock
        self._replace_lock = threading.Lock()  # one replacement at a time (the dialog can stay open for minutes)
        self._pending: tuple[str, str, float] | None = None  # (nonce, new public key, expires)
        self._asks: list[float] = []
        self._seen: set[tuple[str, str, str]] = set()  # signatures already checked: a check takes milliseconds

    def public(self) -> str | None:
        try:
            value = json.loads(self.file.read_text(encoding="utf-8")).get("public")
        except (OSError, json.JSONDecodeError, AttributeError):
            return None
        return value if isinstance(value, str) and HEX_KEY.match(value) else None

    def register(self, public: object, signature: object = None) -> str:
        """Set the key (first time) or replace it (needs a signature from the current key)."""
        if not (isinstance(public, str) and HEX_KEY.match(public)):
            raise ApprovalError("the public key must be 64 hex characters")
        if ed25519.is_small_order(bytes.fromhex(public)):
            raise ApprovalError("that is not a usable public key")
        with self._lock:
            current = self.public()
            if current == public:
                return public
            if current is not None:
                if not (isinstance(signature, str) and HEX_SIG.match(signature) and ed25519.verify(bytes.fromhex(current), replace_message(public), bytes.fromhex(signature))):
                    raise ApprovalError("a key is already set: replacing it needs a signature from the current key")
            self.file.parent.mkdir(parents=True, exist_ok=True)
            temp = self.file.with_suffix(".tmp")
            temp.write_text(json.dumps({"public": public}), encoding="utf-8")
            os.chmod(temp, 0o600)
            os.replace(temp, self.file)
            self._seen.clear()
            return public

    def _usable_key(self, public: object) -> str:
        if not (isinstance(public, str) and HEX_KEY.match(public)) or ed25519.is_small_order(bytes.fromhex(public)):
            raise ApprovalError("that is not a usable public key")
        return public

    def challenge(self, public: object) -> str:
        """Step 1 of a replacement without the old key: a one-time nonce for this new key, valid for two minutes."""
        new = self._usable_key(public)
        with self._replace_lock:
            current = self.public()
            if current is None:
                raise ApprovalError("there is no key to replace: register the key instead")
            if current == new:
                raise ApprovalError("this key is already the approval key")
            now = self._clock()
            self._asks = [t for t in self._asks if now - t < ASK_WINDOW_SECONDS]
            if len(self._asks) >= ASKS_PER_WINDOW:
                raise ApprovalError("too many tries: wait a few minutes")
            self._asks.append(now)
            nonce = secrets.token_hex(16)
            self._pending = (nonce, new, now + CHALLENGE_SECONDS)
            return nonce

    def replace(self, public: object, nonce: object, proof: object) -> str:
        """Step 2: the nonce, signed by the new key, then the person's yes. Any failure spends the nonce."""
        new = self._usable_key(public)
        with self._replace_lock:
            pending, self._pending = self._pending, None  # single use, whatever happens next
            if pending is None or not (isinstance(nonce, str) and NONCE.match(nonce)):
                raise ApprovalError("ask for a new challenge first")
            if pending[2] < self._clock():
                raise ApprovalError("the challenge expired: try again")
            if not secrets.compare_digest(pending[0], nonce) or pending[1] != new:
                raise ApprovalError("that challenge was not made for this key")
            if not (isinstance(proof, str) and HEX_SIG.match(proof) and ed25519.verify(bytes.fromhex(new), confirm_message(nonce, new), bytes.fromhex(proof))):
                raise ApprovalError("the proof does not match the new key")
            try:
                said_yes = self._confirmer()
            except (OSError, subprocess.SubprocessError) as error:
                raise ApprovalError(f"the confirmation could not be shown on this Mac: {error}") from error
            if not said_yes:
                raise ApprovalError("the replacement was not confirmed on this Mac")
            with self._lock:
                self.file.parent.mkdir(parents=True, exist_ok=True)
                temp = self.file.with_suffix(".tmp")
                temp.write_text(json.dumps({"public": new}), encoding="utf-8")
                os.chmod(temp, 0o600)
                os.replace(temp, self.file)
                self._seen.clear()
            return new

    def verify_change(self, change_id: str, digest: str, signature: object) -> bool:
        """Is this the desktop app's signature over this change and this digest? No "seen" shortcut: every approval is checked in full."""
        public = self.public()
        if public is None or not (isinstance(signature, str) and HEX_SIG.match(signature)):
            return False
        return ed25519.verify(bytes.fromhex(public), change_message(change_id, digest), bytes.fromhex(signature))

    def verify(self, job_id: str, fingerprint: str, signature: object) -> bool:
        public = self.public()
        if public is None or not (isinstance(signature, str) and HEX_SIG.match(signature)):
            return False
        token = (public, f"{job_id}:{fingerprint}", signature)
        if token in self._seen:
            return True
        ok = ed25519.verify(bytes.fromhex(public), approve_message(job_id, fingerprint), bytes.fromhex(signature))
        if ok:
            self._seen.add(token)
        return ok
