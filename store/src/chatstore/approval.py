"""Who may approve a scheduled job. Only the desktop app's key, and that key never leaves the desktop app.

The model has a shell on this Mac (when the person allows it), so a file it could edit or a request it could send
cannot be the approval. Instead:

  * The desktop app makes an Ed25519 key pair. The private half stays inside the app (kept encrypted with the
    macOS Keychain). The store keeps only the PUBLIC half, in approver.json.
  * To approve a job the app shows a native macOS dialog with the job's real text. If the person clicks Approve, the
    app signs "this job id + this fingerprint (name, prompt, schedule)" and sends the signature.
  * The store runs a job only if its approval signature verifies against the public key. Editing jobs.json, or calling
    the API, cannot make one: there is no signature to copy and no key to read.

The public key is set once (the first time the app starts). Replacing it needs a signature from the current key.
Until a key is set, nothing can be approved and nothing runs.
"""

from __future__ import annotations

import json
import os
import re
import threading
from pathlib import Path

from . import ed25519

HEX_KEY = re.compile(r"^[0-9a-f]{64}$")
HEX_SIG = re.compile(r"^[0-9a-f]{128}$")


class ApprovalError(ValueError):
    """The key or signature was refused."""


def approve_message(job_id: str, fingerprint: str) -> bytes:
    return f"llama-ui-lab approve v1:{job_id}:{fingerprint}".encode()


def replace_message(new_public: str) -> bytes:
    return f"llama-ui-lab replace-key v1:{new_public}".encode()


class Approver:
    def __init__(self, file: Path) -> None:
        self.file = file
        self._lock = threading.Lock()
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
