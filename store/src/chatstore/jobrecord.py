"""What a job.json must look like before it is restored (jobfolders.py): the fields the scheduler does arithmetic and string work on."""

from __future__ import annotations


def is_number(value: object) -> bool:
    return isinstance(value, (int, float)) and not isinstance(value, bool)


def check_record(job: object, folder_name: str) -> str | None:
    """Why this job.json cannot be restored, in plain words; None when it is a usable record. These are the fields the scheduler
    does arithmetic and string work on: one bad value there would stop it ticking for EVERY job."""
    if not isinstance(job, dict):
        return "it is not a job record"
    if job.get("id") != folder_name:
        return "the id inside does not match the folder's name"
    for key in ("name", "prompt", "schedule"):
        if not isinstance(job.get(key), str) or not job[key].strip():
            return f"'{key}' is missing or not text"
    for key in ("nextRun", "lastRun"):
        if job.get(key) is not None and not is_number(job[key]):
            return f"'{key}' is not a time"
    if not is_number(job.get("created")):
        return "'created' is not a time"
    for key in ("runs", "failures"):
        if key in job and not (isinstance(job[key], int) and not isinstance(job[key], bool)):
            return f"'{key}' is not a number"
    if "tools" in job and job["tools"] is not None:
        if not isinstance(job["tools"], dict):
            return "'tools' is not a record"
    elif not isinstance(job.get("access"), list) or not all(isinstance(g, dict) for g in job["access"]):
        return "'access' is not a list"
    return None


def restorable(record: dict, parent: str | None, approval: tuple[str, str] | None, builtin: tuple[tuple[str, str], ...], report_modes: tuple[str, ...]) -> dict:
    """The record a rebuild puts in jobs.json: what the person's signature covers (id, name, prompt, schedule, access or tools), the
    creation time, and safe values for everything else. Two UNSIGNED fields are still taken from job.json, each checked: `report` (only
    a real mode, else "always") and `enabled` (only if stored as true and the job was not paused by failures), so a hand-edited
    job.json can switch a job off or change how it reports, but never widen what it may do. Nothing else is trusted: no task link, no
    next run (the scheduler works it out), a built-in kind only for the built-in job's own id, and the last answer is cleared (it is
    text a chat's model could have written and the person would read it as the job's own).
    `approval` is the latest approval the store itself recorded (jobrecords.py); the stored approval counts only when it IS that one."""
    out: dict = {k: record[k] for k in ("id", "name", "prompt", "schedule", "created")}
    out.update({"tools": record["tools"]} if record.get("tools") is not None else {"access": record["access"]})
    paused = record.get("pausedByFailure") is True
    out.update(
        enabled=record.get("enabled") is True and not paused,
        pausedByFailure=paused,
        report=record["report"] if record.get("report") in report_modes else "always",
        task=None,
        parent=parent,
        nextRun=None,
        lastRun=record["lastRun"] if is_number(record.get("lastRun")) else None,
        lastStatus=record["lastStatus"][:40] if isinstance(record.get("lastStatus"), str) else None,
        lastAnswer="",
        runs=record["runs"] if isinstance(record.get("runs"), int) and not isinstance(record.get("runs"), bool) else 0,
        failures=record["failures"] if isinstance(record.get("failures"), int) and not isinstance(record.get("failures"), bool) else 0,
        approved=False,
    )
    if (record["id"], record.get("system")) in builtin:
        out["system"] = record["system"]
    if approval is not None and record.get("approvedFingerprint") == approval[0] and record.get("approvalSig") == approval[1]:
        out.update(approved=True, approvedFingerprint=approval[0], approvalSig=approval[1])
    return out
