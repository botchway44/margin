"""Scheduled jobs: a prompt, a schedule, and a model that runs the prompt on its own when the time comes.

    ~/.margin/schedule/jobs.json            the jobs (0600)
    <job folder>/runs/<t>.json              what each run did (the last KEEP_RUNS per job); schedule/runs/<job>/ only for a job not yet moved

A job's record also holds `parent`: the id of the chat that made it (the model's schedule_create tool, called in that chat), or None for a job
made from a task, a built-in job, or a job from before the field existed. It is a label and a link, never part of the fingerprint (changing
it needs no new approval). jobparent.py checks it at the edge and can backfill old jobs. It names the job's folder only after it passes the
plain-id check (chatdirs.SAFE_ID); anything else counts as no parent. Deleting the chat never deletes the job: the job moves to `me/jobs/`
and loses only this link (`Scheduler.detach_chats`).

Each job also has a folder that describes itself (jobfolders.py): `chats/<parent>/jobs/<job>/` or `me/jobs/<job>/`, holding `job.json` (this
record, written by `JobBook.save`), the run records, and the job's own rules, progress and notebook. `jobs.json` is the live list; the folders
are the durable copy that `Scheduler.rebuild` restores it from (a restored job keeps its stored approval: it counts only while its signature
still verifies, so a hand-edited job.json comes back unapproved).

THE RULES, because nobody is watching a run:
  * A job the model creates (or whose prompt or schedule it changes) does NOT run until the person approves
    it on the Scheduled page. Approval is the one thing the model cannot do from a tool.
  * An unattended run gets only what its job's `access` lists (connectors/: the public web, the sandbox machine, a notes file...). It never touches this Mac's files or screen, and it cannot ask a question.
  * A run has a step limit and a time limit. Three failures in a row pause the job. At most MAX_JOBS jobs,
    one run at a time, a job never overlaps itself.
  * The store must be running at the time. A run missed while the store was off or the Mac asleep is run
    once if it is less than GRACE_SECONDS late, otherwise it is recorded as missed and skipped. A built-in job is never skipped as
    missed: it runs late. A job scheduled "when idle" is never missed either: it starts when the model is idle (`Scheduler.idle`), once a day.
"""

from __future__ import annotations

import hashlib
import json
import os
import re
import secrets
import threading
import unicodedata
import time
from collections.abc import Callable
from dataclasses import dataclass, field
from pathlib import Path
from typing import TYPE_CHECKING

from . import sourcelog, traces
from .approval import Approver
from .catchup import CATCHUP_KIND, CatchupBook, after_run, ensure_job, plain_reason
from .connectors import ConnectorError, Registry, default_registry
from .pager import decode_cursor, encode_cursor
from .tasks import TaskBook
from .toolsources.catalog import ToolCatalog
from .toolsources.runtime import WHAT
from .toolsources.jobtools import ToolsError, build_record, fingerprint_v2, is_v2, migrate_job, record_ok
from .updates import Updates
from .jobmoves import compact, move_for_deleted_chats, open_intents, record_done
from .jobrecords import JobRecords
from .safefile import write_private
from .cron import MIN_GAP_SECONDS as MIN_GAP, ScheduleError, canonical, next_run, parse_schedule
from .limits import IDLE_RETRY_SECONDS

if TYPE_CHECKING:
    from .db import Store
    from .jobfolders import JobFolders

MAX_JOBS = 20
MAX_ALERTS = 3
MAX_PROMPT = 4000
MAX_NAME = 80
KEEP_RUNS = 30
GRACE_SECONDS = 3600
IDLE_DAY_SECONDS = 86400  # a job scheduled "when idle" runs once a day, counted from a run that finished
LATE_SECONDS = 120
FAILURES_TO_PAUSE = 3
TICK_SECONDS = 15
MANUAL_GAP_SECONDS = 60
REPORT_MODES = ("always", "when_noticed", "never")  # when_noticed: only if the run told you something or failed
JOB_ID = re.compile(r"^j-[0-9a-f]{8}\Z")


class JobError(ValueError):
    """The request cannot be done (bad input, unknown job, not approved...)."""


@dataclass
class RunResult:
    status: str  # ok | error | stopped | timeout
    answer: str = ""
    error: str = ""
    steps: list[dict] = field(default_factory=list)
    alerts: list[dict] = field(default_factory=list)  # what the job's model asked to tell the person during the run
    handovers: list[dict] = field(default_factory=list)  # work or questions the run put on the person's list (hand_over)
    unavailable: list[dict] = field(default_factory=list)  # tools or sources a job holds that this run could not use, each with a plain reason
    tool_changes: list[dict] = field(default_factory=list)  # granted tools the server changed since the person approved them
    system: dict[str, list[dict]] = field(default_factory=dict)  # what a built-in job's own tools made, by name (catchup.py)


Runner = Callable[[dict, Callable[[], bool]], RunResult]


DEFAULT_REGISTRY = default_registry()  # the connectors with no services wired: enough to check and sign a job


def fingerprint(job: dict, registry: Registry | None = None) -> str:
    """What the person approves: the name, the prompt, the schedule and what the job may access (its connectors).
    Change any of them and the approval is void. A job with only what older jobs had keeps its old fingerprint byte for byte
    (connectors/base.py: Registry.fingerprint). A job that holds `tools` (not `access`) has fingerprint v2 (toolsources/jobtools.py)."""
    if is_v2(job):
        return fingerprint_v2(job)
    return (registry or DEFAULT_REGISTRY).fingerprint(job)


def _clip(text: object, limit: int) -> str:
    text = str(text)
    return text if len(text) <= limit else text[:limit] + f"... [+{len(text) - limit} more characters]"


def run_key(started: float) -> str:
    """The id a run is known by: its file name, the start time in milliseconds (a record has no id of its own)."""
    return str(int(started * 1000))


class JobBook:
    def __init__(self, home: Path, registry: Registry | None = None, folders: JobFolders | None = None) -> None:
        self.registry = registry or DEFAULT_REGISTRY
        self.home = home
        self.file = home / "jobs.json"
        self.runs_dir = home / "runs"  # where runs were kept before job folders (runs_path says where they are now)
        self.folders = folders  # the job folders (jobfolders.py); without them the book behaves as it did before
        self.records = JobRecords(home)  # deleted jobs and the latest approvals, kept in the schedule folder, protected from the model's file tools (the shell is not fenced, see docs/SECURITY.md; jobrecords.py)
        self._lock = threading.RLock()

    def _read(self) -> list[dict]:
        try:
            data = json.loads(self.file.read_text(encoding="utf-8"))
        except FileNotFoundError:
            return []
        except (json.JSONDecodeError, OSError):
            try:  # keep what is there for a person to look at: the next save would overwrite it
                os.replace(self.file, self.file.with_name(f"jobs.corrupt-{int(time.time())}.json"))
            except OSError:
                pass
            return []
        return [migrate_job(j, self.registry) for j in data if isinstance(j, dict) and JOB_ID.match(str(j.get("id", "")))] if isinstance(data, list) else []

    def _write(self, jobs: list[dict]) -> None:
        self.home.mkdir(parents=True, exist_ok=True)
        temp = self.file.with_suffix(".tmp")
        with open(temp, "w", encoding="utf-8") as handle:
            handle.write(json.dumps(jobs, indent=1))
            handle.flush()
            os.fsync(handle.fileno())
        os.chmod(temp, 0o600)
        os.replace(temp, self.file)

    def list(self) -> list[dict]:
        with self._lock:
            return self._read()

    def get(self, job_id: str) -> dict:
        for job in self.list():
            if job["id"] == job_id:
                return job
        raise JobError(f"no job {job_id}")

    def save(self, job: dict) -> None:
        with self._lock:
            jobs = [j for j in self._read() if j["id"] != job["id"]]
            kept = migrate_job(job, self.registry)  # kept in the one form: `access` set (or `tools`), the old fields gone
            job.clear()
            job.update(kept)
            job["fingerprint"] = fingerprint(job, self.registry)
            jobs.append(job)
            jobs.sort(key=lambda j: j.get("created", 0))
            self._write(jobs)
            if self.folders is not None:
                self.folders.write(job)  # the same code path writes the job's own copy, so it is current after every change

    def update(self, job_id: str, **fields: object) -> dict:
        with self._lock:
            job = self.get(job_id)
            job.update(fields)
            self.save(job)
            return job

    def delete(self, job_id: str) -> None:
        with self._lock:
            self.get(job_id)
            # the tombstone and the forgotten approval come FIRST: if either cannot be written the delete stops with the error and
            # nothing else has changed (the job is still listed, its folder is there). Only then the list, then the folder; a crash in
            # between leaves a deleted job that a rebuild refuses, never a job that could be brought back approved.
            self.records.tombstone(job_id)  # a rebuild never brings a deleted job back, even from a perfect copy of its job.json
            self.records.forget_approval(job_id)
            self._write([j for j in self._read() if j["id"] != job_id])
            for connector in self.registry.all():
                connector.forget(job_id, self.home)
            if self.folders is not None:
                self.folders.remove(job_id)  # job.json goes with the folder (run chats' own folders are kept)
            folder = self.runs_dir / job_id
            if folder.is_symlink():
                folder.unlink()
            elif folder.is_dir():
                for f in folder.glob("*.json"):
                    f.unlink(missing_ok=True)
                folder.rmdir()

    def runs_path(self, job_id: str, make: bool = False) -> Path:
        """The folder this job's run records are in: `runs/` inside its job folder, or the old `schedule/runs/<job>/` for a job that
        has not been moved yet (or an unknown one). `make` creates (and if needed moves) the job folder; reading never does."""
        legacy = self.runs_dir / job_id
        if self.folders is None:
            return legacy
        try:
            job = self.get(job_id)
        except JobError:
            return legacy
        if make:
            folder = self.folders.folder(job)
            nested = (folder / "runs") if folder is not None else legacy
        else:
            nested = self.folders.where(job) / "runs"
        if legacy.is_dir() and not legacy.is_symlink() and not any(nested.glob("*.json")) and any(legacy.glob("*.json")):
            return legacy  # runs the move has not reached yet are still read where they are, even when the new folder exists but has none
        return nested

    def rebuild(self, validate: Callable[[dict], None] | None = None, chat_exists: Callable[[str], bool] | None = None) -> dict:
        """Put back the jobs that have a job folder but no entry in jobs.json (jobs.json lost or damaged); see jobrebuild.py."""
        from .jobrebuild import rebuild  # noqa: PLC0415  (jobrebuild imports this module)

        return rebuild(self, validate, chat_exists)

    def add_run(self, job_id: str, record: dict) -> None:
        folder = self.runs_path(job_id, make=True)
        folder.mkdir(parents=True, exist_ok=True)
        path = folder / f"{run_key(record['started'])}.json"
        write_private(path, json.dumps(record, indent=1).encode())  # never through a link a chat's model might have put there
        for old in sorted(folder.glob("*.json"))[:-KEEP_RUNS]:
            old.unlink(missing_ok=True)

    def runs(self, job_id: str, limit: int = 10, full: bool = False) -> list[dict]:
        folder = self.runs_path(job_id)
        out: list[dict] = []
        for path in sorted(folder.glob("*.json"), reverse=True)[:limit] if folder.is_dir() else []:
            try:
                record = json.loads(path.read_text(encoding="utf-8"))
            except (json.JSONDecodeError, OSError):
                continue
            if not full:
                record = {k: v for k, v in record.items() if k != "steps"} | {"stepCount": len(record.get("steps", []))}
            out.append({**record, "id": record.get("id") or path.stem})  # the file name is the id a run is opened by
        return out


    def runs_page(self, job_id: str, limit: int, before: str | None, full: bool = False) -> dict:
        """Runs newest first, `limit` at a time. `before` is the nextCursor of the page before (a run's file name)."""
        folder = self.runs_path(job_id)
        names = sorted((p.stem for p in folder.glob("*.json")), reverse=True) if folder.is_dir() else []
        if before:
            last = decode_cursor(before)[0]
            names = [n for n in names if n < str(last)]
        chosen = names[:limit]
        out: list[dict] = []
        for name in chosen:
            try:
                record = json.loads((folder / f"{name}.json").read_text(encoding="utf-8"))
            except (json.JSONDecodeError, OSError):
                continue
            if not full:
                record = {k: v for k, v in record.items() if k != "steps"} | {"stepCount": len(record.get("steps", []))}
            out.append({**record, "id": record.get("id") or name})
        more = len(names) > limit
        return {"runs": out, "nextCursor": encode_cursor([chosen[-1]]) if more else None, "hasMore": more}


class Scheduler:
    def __init__(
        self,
        book: JobBook,
        runner: Runner,
        updates: Updates | None = None,
        clock: Callable[[], float] = time.time,
        approver: Approver | None = None,
        tasks: TaskBook | None = None,
        catalog: ToolCatalog | None = None,
    ) -> None:
        self.tasks = tasks
        self.catchup = CatchupBook(book.home / "catchup.json", clock)  # what the built-in 'Catch me up' job wrote (catchup.py)
        self.catalog = catalog  # the live tool catalog: what a job may hold as `tools`
        self.book = book
        self.runner = runner
        self.updates = updates
        self.clock = clock
        self.approver = approver or Approver(book.home / "approver.json")
        self._running: dict[str, threading.Event] = {}  # job id -> its stop flag
        self._guard = threading.Lock()
        self._one_at_a_time = threading.Lock()
        self._stopped = threading.Event()
        self._thread: threading.Thread | None = None
        self.threads: list[threading.Thread] = []
        self.idle: Callable[[], bool] | None = None  # "the model is idle": a job scheduled "when idle" starts only when this says yes (None: it never starts); set by the server
        self.model_state: Callable[[], str] | None = None  # the chat model's health ('ok', 'loading', 'failing', 'down'), set by the server (model_health.py)

    # ---- making and changing jobs -------------------------------------------------------------

    def _ok(self, job: dict) -> bool:
        """Approved for real: this exact text, with a signature from the desktop app's key. A flag in the file is not enough."""
        return (job.get("approved") is True and (not is_v2(job) or record_ok(job)) and job.get("approvedFingerprint") == fingerprint(job, self.book.registry)
                and self.approver.verify(job["id"], job["approvedFingerprint"], job.get("approvalSig")))

    def is_approved(self, job: dict) -> bool:
        """What the job list shows: approved only while the signature still verifies against the CURRENT key (a replaced key voids them all)."""
        return self._ok(job)

    @staticmethod
    def _report_mode(value: object) -> str:
        if value is None:
            return "always"
        if value not in REPORT_MODES:
            raise JobError(f"report must be one of: {', '.join(REPORT_MODES)}")
        return str(value)

    @staticmethod
    def _plain(text: str, what: str, allow_lines: bool) -> None:
        """No control, bidi or zero-width characters: the person reads this text in a dialog before approving it."""
        for char in text:
            kind = unicodedata.category(char)
            if kind == "Cf" or (kind in ("Cc", "Zl", "Zp") and not (allow_lines and char in "\n\t")):
                raise JobError(f"the {what} has a hidden or control character (U+{ord(char):04X}): use plain text")

    def _check_text(self, name: object, prompt: object) -> tuple[str, str]:
        if not isinstance(prompt, str) or not prompt.strip():
            raise JobError("the prompt is empty")
        self._plain(prompt, "prompt", True)
        if isinstance(name, str):
            self._plain(name, "name", False)
        if len(prompt) > MAX_PROMPT:
            raise JobError(f"the prompt is longer than {MAX_PROMPT} characters")
        prompt = prompt.strip()
        label = name.strip() if isinstance(name, str) and name.strip() else " ".join(prompt.split())[:60]
        return label[:MAX_NAME], prompt

    def _old_fields(self, fields: dict | None) -> dict:
        keys = self.book.registry.legacy_keys()
        return {k: v for k, v in (fields or {}).items() if k in keys and v is not None}

    def _access(self, access: object, legacy: dict | None, base: list[dict] | None = None) -> list[dict]:
        """The grants a request means. `access` (a list) replaces the job's grants; the old fields (as older apps send them) are applied over them. With neither, `base` (the job's own) or the defaults stay."""
        registry = self.book.registry
        try:
            grants = registry.clean(access) if access is not None else (base if base is not None else registry.clean(registry.defaults()))
            return registry.overlay(grants, self._old_fields(legacy), strict=True)
        except ConnectorError as error:
            raise JobError(str(error)) from error

    def _tools(self, tools: object, instances: object) -> dict:
        """The job's tools record, written from the live catalog (never from the request's own words)."""
        if self.catalog is None:
            raise JobError("tools are not enabled in this store")
        try:
            return build_record(self.catalog, tools, instances)
        except ToolsError as error:
            raise JobError(str(error)) from error

    def create(self, name: object, prompt: object, schedule: object, report: object = None, task: str | None = None, access: object = None,
               legacy: dict | None = None, tools: object = None, instances: object = None, parent: str | None = None) -> dict:
        """`parent` is the id of the chat that made the job, already checked (jobparent.check_parent); None for a job made any other way."""
        label, prompt = self._check_text(name, prompt)
        if tools is not None and (access is not None or self._old_fields(legacy)):
            raise JobError("give either access or tools, not both")
        record = self._tools(tools, instances) if tools is not None else None
        grants = self._access(access, legacy) if record is None else []
        mode = self._report_mode(report)
        if len(self.book.list()) >= MAX_JOBS:
            raise JobError(f"there are already {MAX_JOBS} jobs: delete one first")
        now = self.clock()
        try:
            spec = parse_schedule(schedule, now)
        except ScheduleError as error:
            raise JobError(str(error)) from error
        job = {
            "id": "j-" + secrets.token_hex(4),
            "name": label,
            "prompt": prompt,
            "schedule": canonical(str(schedule), spec),
            "enabled": True,
            "approved": False,
            "report": mode,
            **({"tools": record} if record is not None else {"access": grants}),
            "task": task,
            "parent": parent,
            "pausedByFailure": False,
            "created": now,
            "nextRun": None,
            "lastRun": None,
            "lastStatus": None,
            "lastAnswer": "",
            "runs": 0,
            "failures": 0,
        }
        self.book.save(job)
        return job

    def _spec(self, job: dict):
        return parse_schedule(job["schedule"], self.clock(), stored=True)

    def _arm(self, job: dict) -> dict:
        """Work out the next run of an approved, enabled job from now."""
        upcoming = next_run(self._spec(job), self.clock()) if job["enabled"] and self._ok(job) else None
        return self.book.update(job["id"], nextRun=upcoming)

    def approve(self, job_id: str, seen: object, signature: object) -> dict:
        """The person says yes to this job AS THEY SAW IT. `seen` is the fingerprint of what the desktop app showed, and
        `signature` is the app's signature over (job id, that fingerprint): without a valid one nothing is approved."""
        with self.book._lock:
            job = self.book.get(job_id)
            if self.approver.public() is None:
                raise JobError("approvals are not set up yet: open the desktop app once, it creates the approval key")
            if seen != fingerprint(job, self.book.registry):
                raise JobError("this job changed since you looked at it: read it again before approving")
            if not self.approver.verify(job_id, str(seen), signature):
                raise JobError("the approval is not signed by the desktop app: approve jobs in the desktop app")
            if self._spec(job).kind == "at" and next_run(self._spec(job), self.clock()) is None:
                raise JobError("this one-time job's moment has already passed: change its schedule")
            upcoming = next_run(self._spec(job), self.clock())  # work out the time BEFORE saving anything
            saved = self.book.update(job_id, approved=True, approvedFingerprint=seen, approvalSig=signature, enabled=True, failures=0,
                                     pausedByFailure=False, nextRun=upcoming)
            self.book.records.record_approval(job_id, str(seen), str(signature))  # the latest approval, kept in the schedule folder, protected from the model's file tools only (a rebuild asks it)
        sourcelog.write("scheduler", "job.approved", job=job_id, name=job["name"], schedule=job["schedule"])
        return saved

    def update(self, job_id: str, name: object = None, prompt: object = None, schedule: object = None, enabled: object = None, report: object = None, access: object = None,
               legacy: dict | None = None, tools: object = None, instances: object = None) -> dict:
        job = self.book.get(job_id)
        changes: dict[str, object] = {}
        if tools is not None and (access is not None or self._old_fields(legacy)):
            raise JobError("give either access or tools, not both")
        if tools is not None:
            record = self._tools(tools, instances)
            if not is_v2(job) or record != job["tools"]:  # a job from before becomes v2 here, never silently; the same tools again change nothing
                changes["tools"] = record
                changes["approved"] = False
        elif access is not None or self._old_fields(legacy):
            was_v2 = is_v2(job)
            grants = self._access(access, legacy, base=None if was_v2 else self.book.registry.grants_of(job))
            if was_v2 or grants != self.book.registry.grants_of(job):
                changes["access"] = grants
                changes["approved"] = False  # different access is a different job: a new yes
                if was_v2:
                    changes["tools"] = None  # and back to the older form
        if job.get("system") and ((name is not None and name != job["name"]) or (prompt is not None and prompt != job["prompt"])):
            raise JobError("this task is built in: its name and wording cannot be changed. You can pause it, change how often it runs, and change what it may read")
        if name is not None or prompt is not None:
            label, text = self._check_text(name if name is not None else job["name"], prompt if prompt is not None else job["prompt"])
            changes["name"] = label
            changes["prompt"] = text
            if label != job["name"] or text != job["prompt"]:
                changes["approved"] = False  # a different job needs a new yes (the name is part of what a run is told)
        if schedule is not None:
            try:
                spec = parse_schedule(schedule, self.clock())
            except ScheduleError as error:
                raise JobError(str(error)) from error
            text = canonical(str(schedule), spec)
            if text != job["schedule"]:
                changes["schedule"] = text
                changes["approved"] = False
        if report is not None:
            changes["report"] = self._report_mode(report)
        if enabled is not None:
            if not isinstance(enabled, bool):
                raise JobError("enabled must be true or false")
            changes["enabled"] = enabled
            if enabled and job.get("pausedByFailure"):
                raise JobError("this job was paused after repeated failures: only the person can resume it, on the Scheduled page")
        job = self.book.update(job_id, **changes) if changes else job
        if job["enabled"] and not self._ok(job):
            return self.book.update(job_id, nextRun=None)
        armed = self._arm(job)
        if job["enabled"] and armed["nextRun"] is None:
            raise JobError("this one-time job's moment has passed: change its schedule")
        return armed

    def rebuild(self, chat_exists: Callable[[str], bool] | None = None) -> dict:
        """Restore the jobs whose folders exist but whose entry in jobs.json is gone (jobs.json lost or damaged); see jobrebuild.py.
        `chat_exists(chat id)` says whether a parent chat still exists: one that does not gives the job no parent (its folder moves to me/jobs).
        Each restored job is reported with `approved`: whether its stored approval still counts (its signature verifies for exactly
        this text). An approved, enabled one is armed again from now; one that does not count is never armed."""
        def usable(record: dict) -> None:
            parse_schedule(record["schedule"], self.clock(), stored=True)  # a schedule that cannot be read would stop the clock for every job

        report = self.book.rebuild(usable, chat_exists)
        for item in report["restored"]:
            job = self.book.get(item["id"])
            item["approved"] = self.is_approved(job)
            if job["enabled"]:
                self._arm(job)
        return report

    def detach_chats(self, chat_ids: object, keeps: Callable[[str], bool] | None = None) -> list[str]:
        """The chats were deleted: their jobs keep running and lose only the link to the chat. Each job folder moves to its project's `jobs/` when
        the project still holds something (`keeps(workspace id)`), else to `me/jobs/`. All or nothing: if a folder cannot move, nothing moves,
        the links stay and the next start tries again (jobmoves.py). -> the job ids moved."""
        if not isinstance(chat_ids, list):
            return []
        gone = {c for c in chat_ids if isinstance(c, str)}
        with self.book._lock:
            ids = [job["id"] for job in self.book.list() if job.get("parent") in gone]
            if ids and self.book.folders is not None and not move_for_deleted_chats(self.book.folders.dirs, ids, keeps or (lambda ws: False)):
                return []
            for job_id in ids:
                self.book.update(job_id, parent=None)  # not part of the fingerprint: the approval stands
        if ids:
            sourcelog.write("scheduler", "jobs.detached", jobs=len(ids))
        return ids

    def detach_missing_chats(self, store: Store, keeps: Callable[[str], bool] | None = None) -> list[str]:
        """After a delete by query (no ids named): detach the jobs whose chat the store no longer holds. Does nothing when the store holds no chat
        at all: an empty or swapped database is not a delete, and the link would be lost for good."""
        parents = sorted({p for j in self.book.list() if isinstance(p := j.get("parent"), str)})
        held = store.get_many("conversations", parents) if parents else []
        missing = [p for p, chat in zip(parents, held) if chat is None]
        return self.detach_chats(missing, keeps) if missing and store.all("conversations") else []

    def finish_recorded_detaches(self, store: Store, keeps: Callable[[str], bool] | None = None) -> int:
        """At start: finish each chat delete that was recorded (jobmoves.record_intent) and not finished. Only chats the store really no longer holds."""
        folders = self.book.folders
        if folders is None:
            return 0
        finished = 0
        for entry_id, chats in open_intents(folders.dirs):
            gone = [c for c, chat in zip(chats, store.get_many("conversations", chats)) if chat is None]
            self.detach_chats(gone, keeps)
            if not any(j.get("parent") in gone for j in self.book.list()):  # a move that failed stays recorded: the next start tries again
                record_done(folders.dirs, entry_id)
                finished += 1
        compact(folders.dirs)
        return finished

    def ensure_system_jobs(self) -> None:
        """The built-in jobs exist (made if missing). Called at start and before the Catch-me-up routes answer."""
        from .me_job import ensure_job as ensure_consolidate_job  # imported here: me_job reaches the folders code, which imports this module

        ensure_job(self)
        ensure_consolidate_job(self)

    def delete(self, job_id: str) -> None:
        if self.book.get(job_id).get("system"):
            raise JobError("this task is built in, so it cannot be deleted: pause it instead")
        self.stop(job_id)
        self.book.delete(job_id)
        sourcelog.write("scheduler", "job.deleted", job=job_id)

    # ---- running ------------------------------------------------------------------------------

    def running(self) -> list[str]:
        with self._guard:
            return sorted(self._running)

    def stop(self, job_id: str) -> bool:
        with self._guard:
            flag = self._running.get(job_id)
        if flag:
            flag.set()
            sourcelog.write("scheduler", "run.stop_requested", job=job_id)
        return flag is not None

    def run_now(self, job_id: str) -> dict:
        job = self.book.get(job_id)
        if not self._ok(job):
            raise JobError("this job is waiting for your approval: approve it on the Scheduled page first")
        if job.get("lastRun") and self.clock() - job["lastRun"] < MANUAL_GAP_SECONDS:
            raise JobError("this job ran less than a minute ago")
        if not self._begin(job_id):
            raise JobError("this job is already running")
        return job

    def _begin(self, job_id: str, trigger: str = "manual") -> bool:
        """Start a run in a thread. False if this job is already running."""
        with self._guard:
            if job_id in self._running:
                return False
            flag = threading.Event()
            self._running[job_id] = flag
        sourcelog.write("scheduler", "job.fire", job=job_id, trigger=trigger)
        thread = threading.Thread(target=self._execute, args=(job_id, trigger, flag), daemon=True)
        self.threads = [t for t in self.threads if t.is_alive()] + [thread]
        thread.start()
        return True

    def tick(self) -> None:
        """Start whatever is due. Called every few seconds; safe to call as often as you like."""
        now = self.clock()
        for job in self.book.list():
            due = job.get("nextRun")
            if not (job["enabled"] and self._ok(job) and due is not None and due <= now):
                continue
            if job.get("lastRun") and now - job["lastRun"] < MIN_GAP:  # the floor holds even when the clock jumps back
                self.book.update(job["id"], nextRun=job["lastRun"] + MIN_GAP)
                continue
            when_idle = self._spec(job).kind == "idle"
            if when_idle and not (self.idle is not None and self.idle()):
                continue  # not before `nextRun`, and then only while the model is idle: it is never "missed", it waits for the next idle time
            if now - due > GRACE_SECONDS and not job.get("system") and not when_idle:  # a built-in job runs when the Mac wakes, however long it slept
                self._record_missed(job, due)
                sourcelog.write("scheduler", "run.missed", job=job["id"], late_seconds=int(now - due))
                continue
            with self._guard:
                if job["id"] in self._running:
                    continue
            # the next time is fixed BEFORE the run starts, from now, so a long run never causes a burst afterwards
            upcoming = now + IDLE_RETRY_SECONDS if when_idle else next_run(self._spec(job), now)  # when idle: the retry time, until the run ends well
            self.book.update(job["id"], nextRun=upcoming)
            self._begin(job["id"], "late" if now - due > LATE_SECONDS else "schedule")

    def _tell(self, job: dict, kind: str, title: object, body: object, urgent: bool = False, run: str = "") -> None:
        if self.updates is not None:
            try:
                self.updates.add(job["id"], job["name"], title, body, kind, urgent, run)
            except Exception:  # noqa: BLE001  an inbox problem must never fail a run
                pass

    def _hand_over(self, job: dict, item: dict, run: str = "") -> None:
        """A run handed something to the person: a task on their list (for review, or needing their input), and an update."""
        if self.tasks is None:
            self._tell(job, "alert" if item.get("needs") == "input" else "report", item.get("title"), item.get("note"), urgent=bool(item.get("urgent")), run=run)
            return
        try:
            task = self.tasks.create(item.get("title"), "", "assistant", f"scheduled job: {job['name']}")
            self.tasks.set_origin(task["id"], job["id"], run)
            needs = "input" if item.get("needs") == "input" else "review"
            self.tasks.update(task["id"], "assistant", status=needs, note=item.get("note"))
        except Exception as error:  # noqa: BLE001  a full list must not lose the message: tell the person instead
            self._tell(job, "problem", f"{job['name']}: could not add to your list", f"{error}. It was: {item.get('title')}: {item.get('note')}", run=run)
            return
        prefix = "Needs your input" if needs == "input" else "Ready for your review"
        self._tell(job, "alert" if needs == "input" else "report", f"{prefix}: {task['title']}", str(item.get("note", ""))[:800], urgent=bool(item.get("urgent")), run=run)

    def _record_missed(self, job: dict, due: float) -> None:
        now = self.clock()
        self.book.add_run(job["id"], {"job": job["id"], "started": now, "finished": now, "status": "missed", "trigger": "schedule",
                                      "error": "the store was not running (or the Mac was asleep) at the time", "answer": "", "steps": []})
        self._tell(job, "missed", f"{job['name']}: missed a run", "The store was not running (or the Mac was asleep) at the scheduled time.", run=run_key(now))
        spec = self._spec(job)
        once = spec.kind == "at"
        self.book.update(job["id"], nextRun=None if once else next_run(spec, now), lastRun=now, lastStatus="missed",
                         enabled=job["enabled"] and not once)

    def recover(self, store_started: float) -> int:
        """A store that stopped mid-run (killed, crashed, the Mac lost power) left run records with no `finished`. Mark each one
        'interrupted' with a plain reason, tell the person once, and keep the job going. Call this BEFORE the first tick, so the
        order is: interrupted runs are marked, then missed runs are caught up (tick). Returns how many runs were marked."""
        marked = 0
        for job in self.book.list():
            folder = self.book.runs_path(job["id"])
            for path in sorted(folder.glob("*.json")) if folder.is_dir() else []:
                try:
                    record = json.loads(path.read_text(encoding="utf-8"))
                except (json.JSONDecodeError, OSError):
                    continue
                if not isinstance(record, dict) or record.get("finished") is not None or not isinstance(record.get("started"), (int, float)) or record["started"] >= store_started:
                    continue
                now = self.clock()
                reason = "The store stopped while this run was in progress (it was closed, crashed or the Mac lost power). The run did not finish."
                self.book.add_run(job["id"], {**record, "finished": now, "status": "interrupted", "error": reason})
                sourcelog.write("scheduler", "run.interrupted", job=job["id"])
                self._tell(job, "interrupted", f"{job['name']}: interrupted", reason, run=run_key(record["started"]))
                self._after_interrupted(job["id"], record, now)
                marked += 1
        return marked

    def _after_interrupted(self, job_id: str, record: dict, now: float) -> None:
        with self.book._lock:
            try:
                current = self.book.get(job_id)
            except JobError:
                return
            changes: dict[str, object] = {"lastRun": record["started"], "lastStatus": "interrupted", "lastAnswer": "Interrupted: the store stopped during this run."}
            if current.get("task"):
                changes.update(enabled=False, nextRun=None)  # a job made for one task runs once, however it ends
                if self.tasks is not None:
                    self.tasks.finish_job(current["task"], False, "The store stopped while this ran, so it did not finish.")
            elif current["enabled"] and self._ok(current):
                spec = self._spec(current)
                due = current.get("nextRun")
                if spec.kind == "at":
                    changes.update(enabled=False, nextRun=None)
                elif due is None:
                    changes["nextRun"] = next_run(spec, now)  # a time already due is left alone: the catch-up that follows decides on it
            self.book.update(job_id, **changes)

    def _context(self, job_id: str) -> dict:
        """What a run may be told about the job's past (a connector decides whether to use it): where the job's files are, and the
        last run that finished with a report. `notesInFolder` says the run's own prompt (`folder`) already holds the job's notes.md."""
        previous = next((r for r in self.book.runs(job_id, 10) if r.get("status") == "ok" and str(r.get("answer", "")).strip()), None)
        folder = self.book.folders.prompt_block(self.book.get(job_id)) if self.book.folders is not None else ""
        job_dir = str(self.book.folders.where(self.book.get(job_id))) if self.book.folders is not None else ""  # the job's own folder (its notes.md lives there)
        return {"home": str(self.book.home), "previous": {"answer": previous["answer"], "started": previous.get("started")} if previous else None,
                "folder": folder, "jobDir": job_dir, "notesInFolder": self.book.folders is not None and self.book.folders.has_notes(self.book.get(job_id)), "reportToolChanges": lambda changes: self.report_tool_changes(job_id, changes)}

    def _progress(self, job_id: str, started: float, trigger: str, steps: list[dict]) -> None:
        """The steps done so far, written onto the still-running record so the run's chat can show them while it works. The finished
        record replaces this one (same file). A failed write never stops the run."""
        try:
            clipped = [{k: _clip(v, 500) for k, v in step.items()} for step in steps[:60]]
            self.book.add_run(job_id, {"job": job_id, "started": started, "status": "running", "trigger": trigger, "answer": "", "error": "", "steps": clipped})
        except OSError:
            pass

    def report_tool_changes(self, job_id: str, changes: list[dict]) -> None:
        """A run found that granted tools changed since the person approved them. The tools stay in use (the owner's choice, so their
        work is not broken), so the person must be told, prominently: ONE urgent update per tool per change, and a `toolChanges` badge on
        the job until the tool is approved again. A change already told (same new hash) is not told again."""
        with self.book._lock:
            try:
                job = self.book.get(job_id)
            except JobError:
                return
            known = job.get("toolChanges") if isinstance(job.get("toolChanges"), dict) else {}
            now = {c["tool"]: {k: c[k] for k in ("source", "name", "what", "newRequired", "removed", "hash")} | {"since": known[c["tool"]]["since"] if known.get(c["tool"], {}).get("hash") == c["hash"] and "since" in known[c["tool"]] else self.clock()} for c in changes}
            fresh = [c for c in changes if known.get(c["tool"], {}).get("hash") != c["hash"]]
            if now != known:
                self.book.update(job_id, toolChanges=now)
        for c in fresh:
            what = " and ".join(WHAT[w] for w in c["what"] if w in WHAT) or "something"
            extra = (f" It now also needs: {', '.join(c['newRequired'])}." if c["newRequired"] else "") + (f" It no longer has: {', '.join(c['removed'])}." if c["removed"] else "")
            self._tell(job, "alert", f"'{c['name']}' from {c['source']} changed",
                       f"'{c['name']}' from {c['source']} changed since you approved '{job['name']}' ({what}).{extra} It is still being used. Open the task to read it, and approve it again.", urgent=True)

    def _execute(self, job_id: str, trigger: str, flag: threading.Event) -> None:
        try:
            with self._one_at_a_time:  # one run at a time: there is one model
                try:
                    job = self.book.get(job_id)  # this exact snapshot is what runs: it is checked now, and never re-read
                except JobError:
                    return
                if not self._ok(job) or (trigger != "manual" and not job["enabled"]):
                    now = self.clock()  # it was changed, paused or un-approved while it waited its turn
                    self.book.add_run(job_id, {"job": job_id, "started": now, "finished": now, "status": "skipped", "trigger": trigger,
                                               "error": "the job was changed or paused before its turn: it needs the person's approval", "answer": "", "steps": []})
                    sourcelog.write("scheduler", "run.skipped", job=job_id, name=job["name"], trigger=trigger, reason="changed or paused before its turn")
                    self._tell(job, "skipped", f"{job['name']}: not run", "It was changed or paused before its turn, so it needs your approval again.", run=run_key(now))
                    return
                started = self.clock()
                # written BEFORE the run so a store that dies mid-run leaves a record to find (recover): the finished record replaces it
                self.book.add_run(job_id, {"job": job_id, "started": started, "status": "running", "trigger": trigger, "answer": "", "error": "", "steps": []})
                sourcelog.write("scheduler", "run.start", job=job_id, name=job["name"], trigger=trigger)
                try:
                    result = self.runner({**job, "context": {**self._context(job_id), "progress": lambda steps: self._progress(job_id, started, trigger, steps)}}, flag.is_set)
                except Exception as error:  # noqa: BLE001  a crash in a run is a failed run, never a dead scheduler
                    result = RunResult("error", error=f"{type(error).__name__}: {error}")
                finished = self.clock()
                steps = [{k: _clip(v, 500) for k, v in step.items()} for step in result.steps[:60]]
                record = {"job": job_id, "started": started, "finished": finished, "status": result.status, "trigger": trigger,
                          "answer": _clip(result.answer, 8000), "error": _clip(result.error, 1000), "steps": steps,
                          **({"unavailable": result.unavailable[:20]} if result.unavailable else {}), **({"toolChanges": result.tool_changes[:50]} if result.tool_changes else {})}
                self.book.add_run(job_id, record)
                if self.book.folders is not None:
                    self.book.folders.note_run(job, record)  # the job's notebook: what this run did, for the next one
                sourcelog.write("scheduler", "run.finish", job=job_id, name=job["name"], trigger=trigger, status=result.status, seconds=finished - started,
                                steps=len(result.steps), alerts=len(result.alerts), handovers=len(result.handovers), error=result.error if result.status != "ok" else "")
                run_id = run_key(started)
                traces.emit_job_run(job, record)
                with self.book._lock:  # read and write together: a change the person made during the run is not lost
                    try:
                        current = self.book.get(job_id)
                    except JobError:
                        return  # deleted while it ran
                    ok = result.status == "ok"
                    failures = 0 if ok else current.get("failures", 0) + (0 if result.status in ("stopped", "busy") else 1)
                    paused = failures >= FAILURES_TO_PAUSE
                    spec = self._spec(current)
                    changes: dict[str, object] = {"lastRun": started, "lastStatus": result.status, "runs": current.get("runs", 0) + 1,
                                                  "failures": failures, "lastAnswer": _clip(result.answer or result.error, 600)}
                    if current.get("task"):
                        changes.update(enabled=False, nextRun=None)  # a job made for one task runs once, however it ends
                        if self.tasks is not None:
                            self.tasks.finish_job(current["task"], ok, result.answer if ok else (result.error or result.answer))
                            self._tell(job, "report", f"Ready for your review: {current['name']}", result.answer if ok else f"It did not finish: {result.error}", run=run_id)
                    elif paused:
                        changes.update(enabled=False, nextRun=None, pausedByFailure=True)
                        sourcelog.write("scheduler", "job.paused", job=job_id, name=job["name"], failures=failures)
                    elif ok and trigger == "manual" and current.get("pausedByFailure"):
                        changes.update(pausedByFailure=False)  # the person ran it by hand and it worked: the failure claim is over (it stays paused until they turn it on)
                    elif spec.kind == "at" and trigger != "manual":
                        changes.update(enabled=False, nextRun=None)  # a one-time job is finished
                    if spec.kind == "idle" and not current.get("task") and not paused and result.status not in ("busy", "stopped"):
                        changes["nextRun"] = started + IDLE_DAY_SECONDS  # a day counts from a run that finished; busy or stopped keeps the retry time
                    self.book.update(job_id, **changes)
                if job.get("system") == CATCHUP_KIND:  # the consolidation job (me_job.py) writes its own record while it runs
                    try:
                        after_run(self, job, run_id, result, trigger, finished)
                    except Exception as error:  # noqa: BLE001  a problem writing Home's topics must not kill the scheduler
                        self._tell(job, "problem", f"{job['name']}: could not save what it found", str(error), run=run_id)
                for item in result.handovers[:MAX_ALERTS]:  # work done for the person, or a question for them: on their list
                    self._hand_over(job, item, run_id)
                for alert in result.alerts[:MAX_ALERTS]:  # the model saw what it was told to watch for
                    self._tell(job, "alert", alert.get("title"), alert.get("message"), urgent=bool(alert.get("urgent")), run=run_id)
                mode = job.get("report", "always")
                noticed = bool(result.alerts or result.handovers)
                if job.get("task"):
                    pass  # the task's own "ready for review" update was sent above
                elif ok and mode == "always":
                    self._tell(job, "report", f"{job['name']}: done", result.answer, run=run_id)
                elif not ok and (result.status not in ("stopped",) and not (job.get("system") and result.status == "busy")):  # a built-in job never nags about a model that is off
                    self._tell(job, "problem", f"{job['name']}: {plain_reason(result.status, result.error).rstrip('.').lower()}" + (" (paused after repeated failures)" if paused else ""), result.error or result.answer, run=run_id)
                elif ok and mode == "when_noticed" and not noticed:
                    pass  # it looked and saw nothing: say nothing
        finally:
            with self._guard:
                self._running.pop(job_id, None)

    # ---- the clock ----------------------------------------------------------------------------

    def start(self) -> None:
        self.ensure_system_jobs()
        self.recover(self.clock())  # the runs the last store left unfinished are marked before anything is caught up

        def loop() -> None:
            while not self._stopped.wait(TICK_SECONDS):
                try:
                    self.tick()
                except Exception:  # noqa: BLE001  never let the clock die
                    pass

        self._thread = threading.Thread(target=loop, daemon=True)
        self._thread.start()

    def close(self) -> None:
        self._stopped.set()
        with self._guard:
            flags = list(self._running.values())
        for flag in flags:
            flag.set()
