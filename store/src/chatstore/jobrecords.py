"""What the store keeps about jobs in the schedule folder, away from a chat's job folders: deleted.json and approvals.json.

A job folder (`<chat folder>/jobs/<job>/`, ChatDirs.job) can be read and, before the folder guard, written by the model working in that chat, so
nothing a rebuild decides may rest on what is inside it alone:

  deleted.json    the ids of jobs the person deleted. A rebuild never brings one back, however perfect its job.json looks.
  approvals.json  per job id, the LATEST approval the person gave: its fingerprint and signature. A rebuild restores an approval
                  only when the folder's job.json carries exactly that one. An older, wider approval planted over a newer one
                  therefore comes back unapproved. With this file lost, every restored job comes back to be approved again.

Both are written by the store only (atomic, 0600, never through a link). They are plain, not signed. They are protected from the model's
FILE tools (the schedule folder is in no chat's allowed list), but the shell is not fenced: a command can reach them with relative paths
(see docs/SECURITY.md). Nothing here claims more than that.
"""

from __future__ import annotations

import json
import re
import threading
import time
from pathlib import Path

from .safefile import write_private

MAX_DELETED = 5000


class RecordsDamaged(ValueError):
    """deleted.json exists but cannot be read: a rebuild must not guess which jobs were deleted."""


class JobRecords:
    def __init__(self, home: Path) -> None:
        self.deleted_file = home / "deleted.json"
        self.approvals_file = home / "approvals.json"
        self._lock = threading.RLock()

    @staticmethod
    def _load(path: Path) -> dict | None:
        """The file's object; None when there is no file. ValueError when it is damaged."""
        try:
            data = json.loads(path.read_text(encoding="utf-8"))
        except FileNotFoundError:
            return None
        except (json.JSONDecodeError, UnicodeDecodeError, OSError) as error:
            raise ValueError(f"{path.name} cannot be read") from error
        if not isinstance(data, dict):
            raise ValueError(f"{path.name} is not what the store wrote")
        return data

    def _save(self, path: Path, data: dict) -> None:
        path.parent.mkdir(parents=True, exist_ok=True)
        write_private(path, json.dumps(data, indent=1, sort_keys=True).encode())

    # ---- deleted jobs ---------------------------------------------------------------------------------

    def deleted(self) -> set[str]:
        """Ids of deleted jobs. Raises RecordsDamaged when the file is there but unreadable."""
        try:
            data = self._load(self.deleted_file)
        except ValueError as error:
            raise RecordsDamaged(str(error)) from error
        ids = data.get("ids") if data else None
        return {i for i in ids if isinstance(i, str)} if isinstance(ids, list) else set()

    def tombstone(self, job_id: str) -> None:
        with self._lock:
            try:
                ids = sorted(self.deleted())
            except RecordsDamaged:
                # a damaged record is set aside for a person to look at, and the ids that can still be read in it are KEPT in the new
                # one, so one bad file never makes earlier deletions restorable. If it cannot be set aside, nothing is written (the delete stops).
                ids = self._salvage()
                self.deleted_file.replace(self.deleted_file.with_name(f"deleted.corrupt-{int(time.time())}.json"))
            if job_id not in ids:
                ids.append(job_id)
            self._save(self.deleted_file, {"ids": ids[-MAX_DELETED:]})

    def _salvage(self) -> list[str]:
        """The job ids still readable in a damaged deleted.json (anything shaped like a job id), oldest first."""
        try:
            text = self.deleted_file.read_text(encoding="utf-8", errors="ignore")
        except OSError:
            return []
        seen: list[str] = []
        for found in re.findall(r"(?<![0-9A-Za-z-])j-[0-9a-f]{8}(?![0-9a-f])", text):
            if found not in seen:
                seen.append(found)
        return seen

    # ---- the latest approval of each job --------------------------------------------------------------

    def _approvals(self) -> dict[str, dict]:
        try:
            data = self._load(self.approvals_file)
        except ValueError:
            return {}  # damaged counts as lost: safe, everything is approved again
        found = data.get("approvals") if data else None
        return {k: v for k, v in found.items() if isinstance(k, str) and isinstance(v, dict)} if isinstance(found, dict) else {}

    def approval(self, job_id: str) -> tuple[str, str] | None:
        """(fingerprint, signature) of the person's latest approval of this job, or None."""
        entry = self._approvals().get(job_id)
        if entry and isinstance(entry.get("fingerprint"), str) and isinstance(entry.get("signature"), str):
            return entry["fingerprint"], entry["signature"]
        return None

    def record_approval(self, job_id: str, fingerprint: str, signature: str) -> None:
        with self._lock:
            approvals = self._approvals()
            approvals[job_id] = {"fingerprint": fingerprint, "signature": signature}
            self._save(self.approvals_file, {"approvals": approvals})

    def exists(self) -> bool:
        return self.approvals_file.is_file()

    def forget_approval(self, job_id: str) -> None:
        with self._lock:
            approvals = self._approvals()
            if approvals.pop(job_id, None) is not None:
                self._save(self.approvals_file, {"approvals": approvals})
