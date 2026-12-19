"""Additional tests for me_job.py: every branch, error and edge case not covered by existing tests."""

from __future__ import annotations

from pathlib import Path
from typing import Callable

import pytest

from chatstore.me_consolidate import MeConsolidation, Outcome
from chatstore.me_job import (
    CONSOLIDATE_JOB_ID,
    CONSOLIDATE_KIND,
    CONSOLIDATE_NAME,
    CONSOLIDATE_SCHEDULE,
    PROMPT,
    RoutingRunner,
    ensure_job,
)
from chatstore.schedule import JobBook, JobError, RunResult, Scheduler


def test_ensure_job_creates_job_when_missing(tmp_path: Path) -> None:
    """When the job does not exist, ensure_job creates it with the correct defaults."""
    book = JobBook(tmp_path / "jobs")
    sched = Scheduler(book, lambda job, stop: RunResult("ok"), clock=lambda: 1000.0)
    
    job = ensure_job(sched)
    
    assert job["id"] == CONSOLIDATE_JOB_ID
    assert job["system"] == CONSOLIDATE_KIND
    assert job["name"] == CONSOLIDATE_NAME
    assert job["prompt"] == PROMPT
    assert job["enabled"] is True
    assert job["approved"] is False
    assert job["report"] == "when_noticed"
    assert job["access"] == []
    assert job["task"] is None
    assert job["pausedByFailure"] is False
    assert job["created"] == 1000.0
    assert job["nextRun"] is None
    assert job["lastRun"] is None
    assert job["lastStatus"] is None
    assert job["lastAnswer"] == ""
    assert job["runs"] == 0
    assert job["failures"] == 0
    
    # Verify it was saved
    saved = book.get(CONSOLIDATE_JOB_ID)
    assert saved["id"] == CONSOLIDATE_JOB_ID


def test_ensure_job_returns_existing_job_unchanged(tmp_path: Path) -> None:
    """When the job exists with correct wording, ensure_job returns it unchanged."""
    book = JobBook(tmp_path / "jobs")
    sched = Scheduler(book, lambda job, stop: RunResult("ok"), clock=lambda: 1000.0)
    
    # Create the job first
    ensure_job(sched)
    
    # Call again - should return the same job
    job = ensure_job(sched)
    
    assert job["id"] == CONSOLIDATE_JOB_ID
    assert job["created"] == 1000.0
    assert job["runs"] == 0


def test_ensure_job_updates_when_prompt_changed(tmp_path: Path) -> None:
    """When the prompt changed, ensure_job updates it and voids approval."""
    book = JobBook(tmp_path / "jobs")
    sched = Scheduler(book, lambda job, stop: RunResult("ok"), clock=lambda: 1000.0)
    
    # Create the job
    ensure_job(sched)
    
    # Manually change the prompt
    book.update(CONSOLIDATE_JOB_ID, prompt="old prompt", approved=True, nextRun=5000.0)
    
    # ensure_job should update it back
    job = ensure_job(sched)
    
    assert job["prompt"] == PROMPT
    assert job["approved"] is False
    assert job["nextRun"] is None


def test_ensure_job_updates_when_name_changed(tmp_path: Path) -> None:
    """When the name changed, ensure_job updates it and voids approval."""
    book = JobBook(tmp_path / "jobs")
    sched = Scheduler(book, lambda job, stop: RunResult("ok"), clock=lambda: 1000.0)
    
    # Create the job
    ensure_job(sched)
    
    # Manually change the name
    book.update(CONSOLIDATE_JOB_ID, name="Wrong Name", approved=True)
    
    # ensure_job should update it back
    job = ensure_job(sched)
    
    assert job["name"] == CONSOLIDATE_NAME
    assert job["approved"] is False


def test_ensure_job_updates_when_system_kind_changed(tmp_path: Path) -> None:
    """When the system kind changed, ensure_job updates it and voids approval."""
    book = JobBook(tmp_path / "jobs")
    sched = Scheduler(book, lambda job, stop: RunResult("ok"), clock=lambda: 1000.0)
    
    # Create the job
    ensure_job(sched)
    
    # Manually change the system kind
    book.update(CONSOLIDATE_JOB_ID, system="wrong_kind", approved=True)
    
    # ensure_job should update it back
    job = ensure_job(sched)
    
    assert job["system"] == CONSOLIDATE_KIND
    assert job["approved"] is False


def test_routing_runner_routes_to_agent_for_non_consolidate_job() -> None:
    """RoutingRunner sends non-consolidate jobs to the agent runner."""
    agent_calls: list[dict] = []
    
    def agent_runner(job: dict, stop: Callable[[], bool]) -> RunResult:
        agent_calls.append(job)
        return RunResult("ok", answer="agent result")
    
    runner = RoutingRunner(agent_runner, None)
    job = {"id": "j-12345678", "system": "model", "prompt": "test"}
    
    result = runner(job, lambda: False)
    
    assert result.status == "ok"
    assert result.answer == "agent result"
    assert len(agent_calls) == 1
    assert agent_calls[0]["id"] == "j-12345678"


def test_routing_runner_returns_busy_when_consolidation_not_set(tmp_path: Path) -> None:
    """RoutingRunner returns busy error when consolidation job runs but consolidation is None."""
    runner = RoutingRunner(lambda job, stop: RunResult("ok"), None)
    job = {"id": CONSOLIDATE_JOB_ID, "system": CONSOLIDATE_KIND}
    
    result = runner(job, lambda: False)
    
    assert result.status == "busy"
    assert "consolidation is not set up" in result.error


def test_routing_runner_routes_to_consolidation_for_consolidate_job(tmp_path: Path) -> None:
    """RoutingRunner sends consolidate jobs to the consolidation runner."""
    calls: list[Callable[[], bool]] = []
    
    class FakeConsolidation(MeConsolidation):
        def __init__(self) -> None:
            pass  # skip parent init
        
        def run(self, should_stop: Callable[[], bool] = lambda: False) -> Outcome:
            calls.append(should_stop)
            return Outcome("ok", answer="consolidated", notice="Added 1 line")
    
    agent_calls: list[dict] = []
    runner = RoutingRunner(lambda job, stop: agent_calls.append(job) or RunResult("ok"), FakeConsolidation())
    job = {"id": CONSOLIDATE_JOB_ID, "system": CONSOLIDATE_KIND}
    stop_flag = lambda: False
    
    result = runner(job, stop_flag)
    
    assert result.status == "ok"
    assert result.answer == "consolidated"
    assert len(result.alerts) == 1
    assert result.alerts[0]["title"] == "Learned from your chats"
    assert result.alerts[0]["message"] == "Added 1 line"
    assert result.alerts[0]["urgent"] is False
    assert len(calls) == 1
    assert calls[0] is stop_flag
    assert len(agent_calls) == 0


def test_routing_runner_no_alert_when_no_notice(tmp_path: Path) -> None:
    """RoutingRunner does not add an alert when the outcome has no notice."""
    
    class FakeConsolidation(MeConsolidation):
        def __init__(self) -> None:
            pass
        
        def run(self, should_stop: Callable[[], bool] = lambda: False) -> Outcome:
            return Outcome("ok", answer="nothing to do", notice="")
    
    runner = RoutingRunner(lambda job, stop: RunResult("ok"), FakeConsolidation())
    job = {"id": CONSOLIDATE_JOB_ID, "system": CONSOLIDATE_KIND}
    
    result = runner(job, lambda: False)
    
    assert result.status == "ok"
    assert result.answer == "nothing to do"
    assert len(result.alerts) == 0


def test_routing_runner_passes_error_from_consolidation(tmp_path: Path) -> None:
    """RoutingRunner passes through error status and message from consolidation."""
    
    class FakeConsolidation(MeConsolidation):
        def __init__(self) -> None:
            pass
        
        def run(self, should_stop: Callable[[], bool] = lambda: False) -> Outcome:
            return Outcome("error", error="writer failed")
    
    runner = RoutingRunner(lambda job, stop: RunResult("ok"), FakeConsolidation())
    job = {"id": CONSOLIDATE_JOB_ID, "system": CONSOLIDATE_KIND}
    
    result = runner(job, lambda: False)
    
    assert result.status == "error"
    assert result.error == "writer failed"
    assert len(result.alerts) == 0


def test_routing_runner_passes_stopped_status(tmp_path: Path) -> None:
    """RoutingRunner passes through stopped status from consolidation."""
    
    class FakeConsolidation(MeConsolidation):
        def __init__(self) -> None:
            pass
        
        def run(self, should_stop: Callable[[], bool] = lambda: False) -> Outcome:
            return Outcome("stopped", error="stopped by person")
    
    runner = RoutingRunner(lambda job, stop: RunResult("ok"), FakeConsolidation())
    job = {"id": CONSOLIDATE_JOB_ID, "system": CONSOLIDATE_KIND}
    
    result = runner(job, lambda: False)
    
    assert result.status == "stopped"
    assert result.error == "stopped by person"


def test_routing_runner_handles_job_without_system_field(tmp_path: Path) -> None:
    """RoutingRunner treats a job without a system field as non-consolidate."""
    agent_calls: list[dict] = []
    
    def agent_runner(job: dict, stop: Callable[[], bool]) -> RunResult:
        agent_calls.append(job)
        return RunResult("ok", answer="agent")
    
    runner = RoutingRunner(agent_runner, None)
    job = {"id": "j-12345678", "prompt": "test"}  # no system field
    
    result = runner(job, lambda: False)
    
    assert result.status == "ok"
    assert len(agent_calls) == 1


def test_routing_runner_handles_job_with_wrong_system_kind(tmp_path: Path) -> None:
    """RoutingRunner treats a job with wrong system kind as non-consolidate."""
    agent_calls: list[dict] = []
    
    def agent_runner(job: dict, stop: Callable[[], bool]) -> RunResult:
        agent_calls.append(job)
        return RunResult("ok", answer="agent")
    
    runner = RoutingRunner(agent_runner, None)
    job = {"id": "j-12345678", "system": "wrong_kind", "prompt": "test"}
    
    result = runner(job, lambda: False)
    
    assert result.status == "ok"
    assert len(agent_calls) == 1


def test_ensure_job_uses_scheduler_clock(tmp_path: Path) -> None:
    """ensure_job uses the scheduler's clock for the created timestamp."""
    book = JobBook(tmp_path / "jobs")
    current_time = [2000.0]
    sched = Scheduler(book, lambda job, stop: RunResult("ok"), clock=lambda: current_time[0])
    
    job = ensure_job(sched)
    assert job["created"] == 2000.0
    
    current_time[0] = 3000.0
    book.update(CONSOLIDATE_JOB_ID, prompt="changed")
    job2 = ensure_job(sched)
    # The update should not change the created time
    assert job2["created"] == 2000.0


def test_ensure_job_schedule_is_canonical(tmp_path: Path) -> None:
    """ensure_job stores the canonical form of the schedule."""
    book = JobBook(tmp_path / "jobs")
    sched = Scheduler(book, lambda job, stop: RunResult("ok"), clock=lambda: 1000.0)
    
    job = ensure_job(sched)
    
    # The schedule should be the canonical form
    assert job["schedule"] == CONSOLIDATE_SCHEDULE


def test_routing_runner_with_multiple_consecutive_calls(tmp_path: Path) -> None:
    """RoutingRunner can be called multiple times with different jobs."""
    agent_calls: list[dict] = []
    consolidation_calls: list[Callable[[], bool]] = []
    
    class FakeConsolidation(MeConsolidation):
        def __init__(self) -> None:
            pass
        
        def run(self, should_stop: Callable[[], bool] = lambda: False) -> Outcome:
            consolidation_calls.append(should_stop)
            return Outcome("ok", answer="done")
    
    runner = RoutingRunner(
        lambda job, stop: agent_calls.append(job) or RunResult("ok", answer="agent"),
        FakeConsolidation(),
    )
    
    # First call: agent job
    job1 = {"id": "j-11111111", "system": "model"}
    result1 = runner(job1, lambda: False)
    assert result1.answer == "agent"
    
    # Second call: consolidation job
    job2 = {"id": CONSOLIDATE_JOB_ID, "system": CONSOLIDATE_KIND}
    result2 = runner(job2, lambda: False)
    assert result2.answer == "done"
    
    # Third call: another agent job
    job3 = {"id": "j-22222222", "system": "model"}
    result3 = runner(job3, lambda: False)
    assert result3.answer == "agent"
    
    assert len(agent_calls) == 2
    assert len(consolidation_calls) == 1

def test_ensure_job_moves_the_old_default_to_when_idle_and_voids_approval(tmp_path: Path) -> None:
    from chatstore.me_job import OLD_SCHEDULE

    book = JobBook(tmp_path / "jobs")
    sched = Scheduler(book, lambda job, stop: RunResult("ok"), clock=lambda: 1000.0)
    ensure_job(sched)
    book.update(CONSOLIDATE_JOB_ID, schedule=OLD_SCHEDULE, approved=True, nextRun=5000.0)
    assert OLD_SCHEDULE == "0 3 * * *"
    job = ensure_job(sched)
    assert job["schedule"] == "when idle" and job["approved"] is False and job["nextRun"] is None


def test_ensure_job_keeps_a_schedule_the_person_changed(tmp_path: Path) -> None:
    book = JobBook(tmp_path / "jobs")
    sched = Scheduler(book, lambda job, stop: RunResult("ok"), clock=lambda: 1000.0)
    ensure_job(sched)
    book.update(CONSOLIDATE_JOB_ID, schedule="0 9 * * *", approved=True, nextRun=5000.0)
    job = ensure_job(sched)
    assert job["schedule"] == "0 9 * * *" and job["approved"] is True and job["nextRun"] == 5000.0


def test_a_fresh_store_gets_when_idle(tmp_path: Path) -> None:
    book = JobBook(tmp_path / "jobs")
    sched = Scheduler(book, lambda job, stop: RunResult("ok"), clock=lambda: 1000.0)
    assert ensure_job(sched)["schedule"] == "when idle" == CONSOLIDATE_SCHEDULE
