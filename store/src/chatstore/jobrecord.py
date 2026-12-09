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
    if not isinstance(job.get("enabled"), bool):
        return "'enabled' is not true or false"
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
