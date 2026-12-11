"""The notes a scheduled job keeps between runs live in the job's OWN folder (notes.md), not in the shared
<schedule home>/notes/<job>.txt (board W6, D15). The old file is still read when the job has no folder yet, and a write to the
new place removes it."""

import os
import stat
from pathlib import Path

from chatstore import ed25519
from chatstore.chatdirs import ChatDirs
from chatstore.connectors.memory import MAX_NOTES, Memory, job_notes_file, notes_path, read_notes
from chatstore.jobfolders import JobFolders
from chatstore.schedule import JobBook, RunResult, Scheduler
from chatstore.updates import Updates

from test_schedule import SECRET, Clock

JOB_ID = "j-0123abcd"


def write_notes(home: Path, job_dir: Path, text: str, job_id: str = JOB_ID) -> tuple[str, bool]:
    """update_notes the way a run calls it: the connector, the arguments, no grant of its own, and the run's state."""
    return Memory().run_tool("update_notes", {"text": text}, {}, {"home": str(home), "job": job_id, "jobDir": str(job_dir)})


def test_the_notes_land_in_the_jobs_own_folder_and_nothing_is_made_in_the_schedule_folder(tmp_path: Path) -> None:
    home, job_dir = tmp_path / "schedule", tmp_path / "data" / "me" / "jobs" / JOB_ID
    text, ok = write_notes(home, job_dir, "reported: Acme developer")
    assert ok is True and "Notes saved" in text
    assert (job_dir / "notes.md").read_text(encoding="utf-8") == "reported: Acme developer"
    assert stat.S_IMODE(os.stat(job_dir / "notes.md").st_mode) == 0o600
    assert not (home / "notes").exists()  # the shared folder is not touched at all
    assert not list(job_dir.glob("*.tmp"))  # the temp file was moved, not left behind


def test_read_notes_prefers_the_jobs_own_file_over_the_legacy_one(tmp_path: Path) -> None:
    home, job_dir = tmp_path / "schedule", tmp_path / "data" / "me" / "jobs" / JOB_ID
    legacy = notes_path(home, JOB_ID)
    assert legacy is not None
    legacy.parent.mkdir(parents=True, exist_ok=True)
    legacy.write_text("the old notes", encoding="utf-8")
    own = job_notes_file(str(job_dir))
    assert own is not None
    own.parent.mkdir(parents=True, exist_ok=True)
    own.write_text("the new notes", encoding="utf-8")
    assert read_notes(home, JOB_ID, str(job_dir)) == "the new notes"
    assert legacy.read_text(encoding="utf-8") == "the old notes"  # reading never changes anything


def test_read_notes_falls_back_to_the_legacy_file(tmp_path: Path) -> None:
    home = tmp_path / "schedule"
    legacy = notes_path(home, JOB_ID)
    assert legacy is not None
    legacy.parent.mkdir(parents=True, exist_ok=True)
    legacy.write_text("the old notes", encoding="utf-8")
    assert read_notes(home, JOB_ID, str(tmp_path / "no" / "such" / "folder")) == "the old notes"
    assert read_notes(home, JOB_ID) == "the old notes"  # no jobDir at all: exactly as before


def test_a_write_to_the_new_place_removes_the_legacy_file(tmp_path: Path) -> None:
    home, job_dir = tmp_path / "schedule", tmp_path / "data" / "me" / "jobs" / JOB_ID
    legacy = notes_path(home, JOB_ID)
    assert legacy is not None
    legacy.parent.mkdir(parents=True, exist_ok=True)
    legacy.write_text("the old notes", encoding="utf-8")
    text, ok = write_notes(home, job_dir, "the new notes")
    assert ok is True and "Notes saved" in text
    assert not legacy.exists()
    assert read_notes(home, JOB_ID, str(job_dir)) == "the new notes"


def test_without_a_job_dir_the_old_path_is_used_exactly_as_before(tmp_path: Path) -> None:
    home = tmp_path / "schedule"
    text, ok = Memory().run_tool("update_notes", {"text": "old way"}, {}, {"home": str(home), "job": JOB_ID})
    assert ok is True and "Notes saved" in text
    legacy = notes_path(home, JOB_ID)
    assert legacy is not None
    assert legacy.read_text(encoding="utf-8") == "old way"
    assert stat.S_IMODE(os.stat(legacy).st_mode) == 0o600
    assert read_notes(home, JOB_ID) == "old way"


def test_notes_longer_than_the_limit_are_refused_and_nothing_is_written(tmp_path: Path) -> None:
    home, job_dir = tmp_path / "schedule", tmp_path / "data" / "me" / "jobs" / JOB_ID
    text, ok = write_notes(home, job_dir, "x" * (MAX_NOTES + 1))
    assert ok is False and f"under {MAX_NOTES}" in text
    assert not job_dir.exists() and not (home / "notes").exists()
    text, ok = Memory().run_tool("update_notes", {"text": "x" * (MAX_NOTES + 1)}, {}, {"home": str(home), "job": JOB_ID})
    assert ok is False and not (home / "notes").exists()


def test_a_job_id_that_is_not_a_job_id_writes_nothing(tmp_path: Path) -> None:
    home, job_dir = tmp_path / "schedule", tmp_path / "data" / "me" / "jobs" / JOB_ID
    text, ok = write_notes(home, job_dir, "no job here", job_id="not-a-job")
    assert ok is False and "not available" in text
    assert not job_dir.exists() and not (home / "notes").exists()


def test_a_notes_md_that_is_a_link_is_not_read(tmp_path: Path) -> None:
    home, job_dir = tmp_path / "schedule", tmp_path / "data" / "me" / "jobs" / JOB_ID
    other = tmp_path / "elsewhere" / "notes.md"
    other.parent.mkdir(parents=True)
    other.write_text("somebody else's notes", encoding="utf-8")
    own = job_notes_file(str(job_dir))
    assert own is not None
    own.parent.mkdir(parents=True, exist_ok=True)
    os.symlink(other, own)
    assert read_notes(home, JOB_ID, str(job_dir)) == ""
    legacy = notes_path(home, JOB_ID)
    assert legacy is not None
    legacy.parent.mkdir(parents=True, exist_ok=True)
    legacy.write_text("the old notes", encoding="utf-8")
    assert read_notes(home, JOB_ID, str(job_dir)) == "the old notes"  # the link is skipped, the old file is still read


def test_the_prompt_shows_the_notes_of_the_jobs_own_folder(tmp_path: Path) -> None:
    home, job_dir = tmp_path / "schedule", tmp_path / "data" / "me" / "jobs" / JOB_ID
    write_notes(home, job_dir, "reported: Acme developer")
    text = Memory().prompt({"connector": "memory"}, {"id": JOB_ID, "context": {"home": str(home), "jobDir": str(job_dir), "previous": None}})
    assert "This job has memory" in text and "reported: Acme developer" in text
    assert "Your notes are empty." not in text


def test_the_run_context_carries_the_jobs_folder(tmp_path: Path) -> None:
    """schedule.py `_context` tells a run where the job's folder is, so its notes can be kept there."""
    dirs = ChatDirs.at(tmp_path / "data")
    clock = Clock()
    sched = Scheduler(JobBook(tmp_path / "schedule", folders=JobFolders(dirs)), lambda job, stop: RunResult("ok"), Updates(tmp_path / "u.json", clock=clock), clock=clock)
    sched.approver.register(ed25519.public_key(SECRET).hex())
    job = sched.create("check job applications", "check every morning", "every 1h", access=[{"connector": "memory"}])
    context = sched._context(job["id"])
    assert context["jobDir"] == str(dirs.me / "jobs" / job["id"])
    assert context["home"] == str(tmp_path / "schedule")
    plain = Scheduler(JobBook(tmp_path / "schedule"), lambda job, stop: RunResult("ok"), Updates(tmp_path / "u2.json", clock=clock), clock=clock)
    plain.create("check job applications", "check every morning", "every 1h", access=[{"connector": "memory"}])
    assert plain._context(plain.book.list()[0]["id"])["jobDir"] == ""  # a book with no job folders says nothing


# ---- C-261: the connector reads notes with the same checks as the run's block --------------------------------

def test_a_notes_md_with_only_a_nul_byte_in_valid_utf8_reads_as_nothing(tmp_path: Path) -> None:
    home, job_dir = tmp_path / "schedule", tmp_path / "data" / "me" / "jobs" / JOB_ID
    own = job_notes_file(str(job_dir))
    assert own is not None
    own.parent.mkdir(parents=True)
    own.write_bytes(b"valid text NUL-ONLY-5519 \x00 more")
    assert read_notes(home, JOB_ID, str(job_dir)) == ""


def test_a_notes_md_with_bad_bytes_or_a_second_hard_link_reads_as_nothing(tmp_path: Path) -> None:
    home, job_dir = tmp_path / "schedule", tmp_path / "data" / "me" / "jobs" / JOB_ID
    own = job_notes_file(str(job_dir))
    assert own is not None
    own.parent.mkdir(parents=True)
    own.write_bytes(b"start \xff\xfe damaged DAMAGED-6613")
    assert read_notes(home, JOB_ID, str(job_dir)) == ""
    own.unlink()
    elsewhere = tmp_path / "elsewhere.txt"
    elsewhere.write_text("LINKED-4471", encoding="utf-8")
    os.link(elsewhere, own)
    assert read_notes(home, JOB_ID, str(job_dir)) == ""


def test_a_damaged_old_notes_file_reads_as_nothing_and_does_not_raise(tmp_path: Path) -> None:
    home = tmp_path / "schedule"
    legacy = notes_path(home, JOB_ID)
    assert legacy is not None
    legacy.parent.mkdir(parents=True)
    legacy.write_bytes(b"old \xff\xfe damaged DAMAGED-2210")
    assert read_notes(home, JOB_ID) == ""
    legacy.write_bytes(b"old \x00 text")
    assert read_notes(home, JOB_ID) == ""


# ---- C-263: the notes reach the run once ------------------------------------------------------------------------

def _run_text(sched: Scheduler, job_id: str) -> str:
    """Everything a run is told about the job: the folder block (task message) and the connector's own prompt (system message)."""
    context = sched._context(job_id)
    return context["folder"] + "\n" + Memory().prompt({"connector": "memory"}, {"id": job_id, "context": context})


def test_a_job_with_a_folder_is_shown_its_notes_once(tmp_path: Path) -> None:
    dirs = ChatDirs.at(tmp_path / "data")
    clock = Clock()
    sched = Scheduler(JobBook(tmp_path / "schedule", folders=JobFolders(dirs)), lambda job, stop: RunResult("ok"), Updates(tmp_path / "u.json", clock=clock), clock=clock)
    sched.approver.register(ed25519.public_key(SECRET).hex())
    job = sched.create("check job applications", "check every morning", "every 1h", access=[{"connector": "memory"}])
    own = job_notes_file(str(dirs.me / "jobs" / job["id"]))
    assert own is not None
    own.write_text("reported: ACME-DEV-7781", encoding="utf-8")
    text = _run_text(sched, job["id"])
    assert text.count("ACME-DEV-7781") == 1
    assert "update_notes" in text and "Your notes are empty." not in text


def test_a_job_without_a_folder_still_gets_its_old_notes_from_the_connector(tmp_path: Path) -> None:
    clock = Clock()
    sched = Scheduler(JobBook(tmp_path / "schedule"), lambda job, stop: RunResult("ok"), Updates(tmp_path / "u.json", clock=clock), clock=clock)
    sched.approver.register(ed25519.public_key(SECRET).hex())
    job = sched.create("check job applications", "check every morning", "every 1h", access=[{"connector": "memory"}])
    legacy = notes_path(tmp_path / "schedule", job["id"])
    assert legacy is not None
    legacy.parent.mkdir(parents=True)
    legacy.write_text("reported: OLD-ACME-3302", encoding="utf-8")
    assert _run_text(sched, job["id"]).count("OLD-ACME-3302") == 1


def test_an_empty_notes_file_says_so(tmp_path: Path) -> None:
    dirs = ChatDirs.at(tmp_path / "data")
    clock = Clock()
    sched = Scheduler(JobBook(tmp_path / "schedule", folders=JobFolders(dirs)), lambda job, stop: RunResult("ok"), Updates(tmp_path / "u.json", clock=clock), clock=clock)
    sched.approver.register(ed25519.public_key(SECRET).hex())
    job = sched.create("check job applications", "check every morning", "every 1h", access=[{"connector": "memory"}])
    assert "Your notes are empty." in _run_text(sched, job["id"])
