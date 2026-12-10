"""Rebuild jobs.json from the job folders (memory v2 slice 3c; the rules are written out in docs/plans/memory-v2.md 3.3).

A job folder can be read, and was once writable, by the model working in the chat it sits in. So a restored job is never trusted
for more than its signed text, and three things the model cannot touch decide the rest:
  * jobs.json entries that exist are never overwritten;
  * a job the person deleted (schedule/deleted.json) is never restored;
  * an approval is restored only if it is the LATEST one the store recorded (schedule/approvals.json), and it still counts only while
    its signature verifies for exactly the job's text, as for any job.
The folder's place, not what job.json says, gives the parent chat (and a chat that no longer exists gives none). Every field the
signature does not cover is reset to a safe value (jobrecord.restorable). A job.json that is damaged, linked, oversized, unusable,
or whose job id is in two folders is skipped and named.
"""

from __future__ import annotations

from collections import Counter
from collections.abc import Callable

from . import sourcelog
from .catchup import CATCHUP_JOB_ID, CATCHUP_KIND
from .me_job import CONSOLIDATE_JOB_ID, CONSOLIDATE_KIND
from .connectors import ConnectorError
from .cron import ScheduleError
from .jobrecord import check_record, restorable
from .jobrecords import RecordsDamaged
from .schedule import REPORT_MODES, JobBook, JobError
from .toolsources.jobtools import ToolsError, migrate_job


def _usable(book: JobBook, folder, place: str | None, kinds: set[str], validate: Callable[[dict], None] | None, chat_exists: Callable[[str], bool] | None) -> dict | str:
    """The record to restore from this job folder, or the plain reason it cannot be."""
    assert book.folders is not None
    try:
        record = book.folders.read(folder)
        reason = check_record(record, folder.name)
        if reason is not None:
            return reason
        if validate is not None:
            validate(record)
        parent = place if place is None or chat_exists is None or chat_exists(place) else None
        clean = restorable(record, parent, book.records.approval(folder.name), ((CATCHUP_JOB_ID, CATCHUP_KIND), (CONSOLIDATE_JOB_ID, CONSOLIDATE_KIND)), REPORT_MODES)
        if clean.get("system") and clean["system"] in kinds:
            return "this built-in task already exists"
        return migrate_job(clean, book.registry)
    except (ValueError, KeyError, TypeError, ConnectorError, ToolsError, ScheduleError) as error:
        return f"it is not a usable job record ({error})"


def rebuild(book: JobBook, validate: Callable[[dict], None] | None = None, chat_exists: Callable[[str], bool] | None = None) -> dict:
    """-> {restored: [{id, parent, name}], kept: [id], skipped: [{path, reason}]}"""
    if book.folders is None:
        raise JobError("job folders are not enabled in this store")
    restored: list[dict] = []
    kept: list[str] = []
    skipped: list[dict] = []
    with book._lock:
        try:
            deleted = book.records.deleted()
        except RecordsDamaged as error:
            raise JobError(f"nothing was restored: {error}, so the store cannot tell which jobs you deleted") from error
        have = {j["id"]: j for j in book._read()}
        kinds = {j["system"] for j in have.values() if j.get("system")}
        entries = list(book.folders.scan())
        copies = Counter(folder.name for folder, _place in entries)
        for folder, place in entries:
            shown = f"{place or 'me'}/jobs/{folder.name}/job.json"
            if folder.name in have:
                if (folder / "job.json").is_file():
                    kept.append(folder.name)
                continue
            if folder.name in deleted:
                skipped.append({"path": shown, "reason": "you deleted this job, so it is not restored"})
                continue
            if copies[folder.name] > 1:
                skipped.append({"path": shown, "reason": "the same job is in two folders: neither is restored"})
                continue
            found = _usable(book, folder, place, kinds, validate, chat_exists)
            if isinstance(found, str):
                skipped.append({"path": shown, "reason": found})
                continue
            restored.append(found)
        for record in restored:
            book.save(record)
    sourcelog.write("scheduler", "jobs.rebuilt", restored=len(restored), kept=len(kept), skipped=len(skipped))
    return {"restored": [{"id": r["id"], "parent": r.get("parent"), "name": r["name"]} for r in restored], "kept": kept, "skipped": skipped}
