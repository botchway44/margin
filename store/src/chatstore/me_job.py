"""The built-in scheduled job that consolidates what the person's recent chats hold about them into `me/notes.md` (me_consolidate.py does the work).

It is an ordinary job (schedule.py) like 'Catch me up': it exists from the first start, cannot be deleted or reworded (the person can pause it and change how often it runs),
and runs ONLY after the person approves it (the desktop app's native dialog), so nothing reaches `me/` from a job they never saw. Unlike a model job it runs no tool loop: the
scheduler hands the run to `MeConsolidation.run`, which makes one writer call per scope and writes through me_changes.Changes (every change keeps the old content and can be undone).
"""

from __future__ import annotations

from collections.abc import Callable
from typing import TYPE_CHECKING

from .me_consolidate import MeConsolidation

if TYPE_CHECKING:
    from .schedule import RunResult, Runner, Scheduler

CONSOLIDATE_JOB_ID = "j-c0150d8e"
CONSOLIDATE_KIND = "consolidate"
CONSOLIDATE_NAME = "Learn from my chats"
CONSOLIDATE_SCHEDULE = "0 3 * * *"

PROMPT = """Once a day, read the notes.md, progress.md and active pins of the chats you used in the last 14 days (never a private chat, and nothing else is shown to the writer from a chat: no messages, notebook or files), and add lasting facts about you to "what Margin knows about you" (me/notes.md): a lasting goal, your level in a subject, how you like to work.
It works one project at a time, so one project's notes are never read together with another's.
A line is written by itself only when your own words in that chat say it (checked in code, not by the model) and it is in a chat that is not part of a project. Any other line, a line from a project, and a line that says something different from what is already in your notes is not written: it is shown to you to decide. Every change keeps the old text and has an Undo on the Memory and Scheduled pages.
It uses only the small model on this computer. If your summary writer is Claude or Codex it does not run (it says so in its result), because text from your chats is never sent outside this computer."""


def ensure_job(scheduler: Scheduler) -> dict:
    """Make the built-in job if it is missing; when the shipped wording changed, update it (which voids the old approval, as for any task)."""
    from .cron import canonical, parse_schedule
    from .schedule import JobError

    with scheduler.book._lock:
        try:
            job = scheduler.book.get(CONSOLIDATE_JOB_ID)
        except JobError:
            now = scheduler.clock()
            spec = parse_schedule(CONSOLIDATE_SCHEDULE, now)
            job = {"id": CONSOLIDATE_JOB_ID, "system": CONSOLIDATE_KIND, "name": CONSOLIDATE_NAME, "prompt": PROMPT, "schedule": canonical(CONSOLIDATE_SCHEDULE, spec),
                   "enabled": True, "approved": False, "report": "when_noticed", "access": scheduler.book.registry.clean([]),  # it reads no account and no site
                   "task": None, "pausedByFailure": False, "created": now, "nextRun": None, "lastRun": None, "lastStatus": None, "lastAnswer": "",
                   "runs": 0, "failures": 0}
            scheduler.book.save(job)
            return job
        if job["prompt"] != PROMPT or job["name"] != CONSOLIDATE_NAME or job.get("system") != CONSOLIDATE_KIND:
            return scheduler.book.update(CONSOLIDATE_JOB_ID, prompt=PROMPT, name=CONSOLIDATE_NAME, system=CONSOLIDATE_KIND, approved=False, nextRun=None)
        return job


class RoutingRunner:
    """The scheduler's runner: the consolidation job goes to MeConsolidation (no model tool loop), every other job to the agent runner."""

    def __init__(self, agent: Runner, consolidation: MeConsolidation | None) -> None:
        self.agent = agent
        self.consolidation = consolidation

    def __call__(self, job: dict, should_stop: Callable[[], bool]) -> RunResult:
        from .schedule import RunResult

        if job.get("system") != CONSOLIDATE_KIND:
            return self.agent(job, should_stop)
        if self.consolidation is None:
            return RunResult("busy", error="the consolidation is not set up in this store")
        outcome = self.consolidation.run(should_stop)
        alerts = [{"title": "Learned from your chats", "message": outcome.notice, "urgent": False}] if outcome.notice else []
        return RunResult(outcome.status, answer=outcome.answer, error=outcome.error, alerts=alerts)
