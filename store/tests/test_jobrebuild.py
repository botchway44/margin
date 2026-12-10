"""Tests for jobrebuild.py."""

import json
from pathlib import Path

import pytest

from chatstore.chatdirs import ChatDirs
from chatstore.jobfolders import JobFolders
from chatstore.jobrecords import RecordsDamaged
from chatstore.schedule import JobBook, JobError
from chatstore.jobrebuild import rebuild


def _make_dirs(tmp_path: Path) -> ChatDirs:
    """Create a ChatDirs layout under tmp_path with me/jobs/ and a chat folder."""
    root = tmp_path / "data"
    root.mkdir()
    (root / "me" / "jobs").mkdir(parents=True)
    (root / "chats").mkdir()
    return ChatDirs.at(root)


def _make_book(tmp_path: Path) -> JobBook:
    """Create a JobBook with folders enabled under tmp_path."""
    home = tmp_path / "schedule"
    home.mkdir()
    dirs = _make_dirs(tmp_path)
    folders = JobFolders(dirs)
    return JobBook(home, folders=folders)


def _write_job_json(folder: Path, record: dict) -> None:
    """Write a job.json into the folder."""
    folder.mkdir(parents=True, exist_ok=True)
    (folder / "job.json").write_text(json.dumps(record), encoding="utf-8")


def _valid_record(job_id: str, name: str = "test", parent: str | None = None) -> dict:
    """A minimal valid job record."""
    return {
        "id": job_id,
        "name": name,
        "prompt": "do something",
        "schedule": "0 9 * * *",
        "created": 1000000.0,
        "access": [],
        "enabled": True,
        "report": "always",
    }


def test_rebuild_raises_when_folders_not_enabled(tmp_path: Path) -> None:
    """rebuild raises JobError when book.folders is None."""
    home = tmp_path / "schedule"
    home.mkdir()
    book = JobBook(home, folders=None)
    with pytest.raises(JobError, match="job folders are not enabled"):
        rebuild(book)


def test_rebuild_empty_returns_empty_lists(tmp_path: Path) -> None:
    """No job folders means empty restored/kept/skipped."""
    book = _make_book(tmp_path)
    result = rebuild(book)
    assert result == {"restored": [], "kept": [], "skipped": []}


def test_rebuild_restores_job_from_folder(tmp_path: Path) -> None:
    """A valid job folder is restored."""
    book = _make_book(tmp_path)
    job_id = "j-aaaaaaaa"
    folder = tmp_path / "data" / "me" / "jobs" / job_id
    _write_job_json(folder, _valid_record(job_id))
    result = rebuild(book)
    assert len(result["restored"]) == 1
    assert result["restored"][0]["id"] == job_id
    assert result["restored"][0]["name"] == "test"
    assert result["kept"] == []
    assert result["skipped"] == []


def test_rebuild_keeps_existing_job(tmp_path: Path) -> None:
    """A job already in jobs.json is kept, not restored again."""
    book = _make_book(tmp_path)
    job_id = "j-bbbbbbbb"
    # Write a job to jobs.json first
    record = _valid_record(job_id)
    book.save(record)
    # Now create the folder
    folder = tmp_path / "data" / "me" / "jobs" / job_id
    _write_job_json(folder, record)
    result = rebuild(book)
    assert result["restored"] == []
    assert result["kept"] == [job_id]
    assert result["skipped"] == []


def test_rebuild_skips_deleted_job(tmp_path: Path) -> None:
    """A job in deleted.json is not restored."""
    book = _make_book(tmp_path)
    job_id = "j-cccccccc"
    # Mark as deleted
    book.records.tombstone(job_id)
    # Create the folder
    folder = tmp_path / "data" / "me" / "jobs" / job_id
    _write_job_json(folder, _valid_record(job_id))
    result = rebuild(book)
    assert result["restored"] == []
    assert result["kept"] == []
    assert len(result["skipped"]) == 1
    assert "deleted" in result["skipped"][0]["reason"]


def test_rebuild_skips_duplicate_folder_names(tmp_path: Path) -> None:
    """A job id in two folders is skipped."""
    book = _make_book(tmp_path)
    job_id = "j-dddddddd"
    # Create two folders with the same job id
    folder1 = tmp_path / "data" / "me" / "jobs" / job_id
    folder2 = tmp_path / "data" / "chats" / "chat1" / "jobs" / job_id
    folder2.parent.mkdir(parents=True, exist_ok=True)
    _write_job_json(folder1, _valid_record(job_id))
    _write_job_json(folder2, _valid_record(job_id))
    result = rebuild(book)
    assert result["restored"] == []
    assert len(result["skipped"]) == 2
    assert all("two folders" in s["reason"] for s in result["skipped"])


def test_rebuild_skips_invalid_record(tmp_path: Path) -> None:
    """A job.json with bad data is skipped with a specific reason."""
    book = _make_book(tmp_path)
    job_id = "j-eeeeeeee"
    folder = tmp_path / "data" / "me" / "jobs" / job_id
    # Write invalid record (missing required field)
    bad_record = {"id": job_id, "name": "test"}  # missing prompt, schedule, etc.
    _write_job_json(folder, bad_record)
    result = rebuild(book)
    assert result["restored"] == []
    assert len(result["skipped"]) == 1
    assert "prompt" in result["skipped"][0]["reason"]


def test_rebuild_skips_missing_job_json(tmp_path: Path) -> None:
    """A folder without job.json is skipped with a specific reason."""
    book = _make_book(tmp_path)
    job_id = "j-ffffffff"
    folder = tmp_path / "data" / "me" / "jobs" / job_id
    folder.mkdir(parents=True)
    # No job.json written
    result = rebuild(book)
    assert result["restored"] == []
    assert len(result["skipped"]) == 1
    assert "not a usable job record" in result["skipped"][0]["reason"]
    assert "no job.json" in result["skipped"][0]["reason"]


def test_rebuild_skips_symlink_job_json(tmp_path: Path) -> None:
    """A symlink at job.json is skipped."""
    book = _make_book(tmp_path)
    job_id = "j-11111111"
    folder = tmp_path / "data" / "me" / "jobs" / job_id
    folder.mkdir(parents=True)
    # Create a symlink
    target = tmp_path / "target.json"
    target.write_text(json.dumps(_valid_record(job_id)))
    (folder / "job.json").symlink_to(target)
    result = rebuild(book)
    assert result["restored"] == []
    assert len(result["skipped"]) == 1
    assert "not a usable job record" in result["skipped"][0]["reason"]


def test_rebuild_skips_id_mismatch(tmp_path: Path) -> None:
    """A job.json whose id doesn't match folder name is skipped."""
    book = _make_book(tmp_path)
    job_id = "j-22222222"
    folder = tmp_path / "data" / "me" / "jobs" / job_id
    # Write record with wrong id
    wrong_record = _valid_record("j-33333333")
    _write_job_json(folder, wrong_record)
    result = rebuild(book)
    assert result["restored"] == []
    assert len(result["skipped"]) == 1
    assert "id inside does not match" in result["skipped"][0]["reason"]


def test_rebuild_sets_parent_from_folder_location(tmp_path: Path) -> None:
    """A job in a chat folder gets that chat as parent."""
    book = _make_book(tmp_path)
    job_id = "j-44444444"
    chat_id = "chat1"
    folder = tmp_path / "data" / "chats" / chat_id / "jobs" / job_id
    _write_job_json(folder, _valid_record(job_id))
    result = rebuild(book)
    assert len(result["restored"]) == 1
    assert result["restored"][0]["parent"] == chat_id


def test_rebuild_sets_parent_none_for_me_jobs(tmp_path: Path) -> None:
    """A job in me/jobs/ gets parent=None."""
    book = _make_book(tmp_path)
    job_id = "j-55555555"
    folder = tmp_path / "data" / "me" / "jobs" / job_id
    _write_job_json(folder, _valid_record(job_id))
    result = rebuild(book)
    assert len(result["restored"]) == 1
    assert result["restored"][0]["parent"] is None


def test_rebuild_chat_exists_callback_filters_parent(tmp_path: Path) -> None:
    """chat_exists callback can set parent to None if chat doesn't exist."""
    book = _make_book(tmp_path)
    job_id = "j-66666666"
    chat_id = "chat1"
    folder = tmp_path / "data" / "chats" / chat_id / "jobs" / job_id
    _write_job_json(folder, _valid_record(job_id))
    # chat_exists returns False for chat1
    result = rebuild(book, chat_exists=lambda c: c != chat_id)
    assert len(result["restored"]) == 1
    assert result["restored"][0]["parent"] is None


def test_rebuild_validate_callback_can_reject(tmp_path: Path) -> None:
    """validate callback can reject a job by raising."""
    book = _make_book(tmp_path)
    job_id = "j-77777777"
    folder = tmp_path / "data" / "me" / "jobs" / job_id
    _write_job_json(folder, _valid_record(job_id))

    def reject_all(record: dict) -> None:
        raise ValueError("rejected")

    result = rebuild(book, validate=reject_all)
    assert result["restored"] == []
    assert len(result["skipped"]) == 1
    assert "not a usable job record" in result["skipped"][0]["reason"]


def test_rebuild_skips_builtin_conflict(tmp_path: Path) -> None:
    """A job with the builtin job id and system field matching an existing job's system is skipped."""
    book = _make_book(tmp_path)
    # The builtin job id is j-ca7c4a00 with system "catchup"
    # Create an existing job with system "catchup" so it's in kinds
    job_id1 = "j-88888888"
    existing = _valid_record(job_id1, name="existing")
    existing["system"] = "catchup"
    book.save(existing)
    # Create folder with the builtin job id and system "catchup"
    builtin_id = "j-ca7c4a00"
    folder = tmp_path / "data" / "me" / "jobs" / builtin_id
    builtin_job = _valid_record(builtin_id, name="catchup job")
    builtin_job["system"] = "catchup"
    _write_job_json(folder, builtin_job)
    result = rebuild(book)
    assert result["restored"] == []
    assert len(result["skipped"]) == 1
    assert "built-in task already exists" in result["skipped"][0]["reason"]


def test_rebuild_records_damaged_raises_job_error(tmp_path: Path) -> None:
    """When deleted.json is damaged, rebuild raises JobError."""
    book = _make_book(tmp_path)
    # Write invalid deleted.json
    deleted_file = tmp_path / "schedule" / "deleted.json"
    deleted_file.write_text("not json", encoding="utf-8")
    job_id = "j-aaaaaaaa"
    folder = tmp_path / "data" / "me" / "jobs" / job_id
    _write_job_json(folder, _valid_record(job_id))
    with pytest.raises(JobError, match="nothing was restored"):
        rebuild(book)


def test_rebuild_restored_job_is_saved(tmp_path: Path) -> None:
    """A restored job is written to jobs.json."""
    book = _make_book(tmp_path)
    job_id = "j-bbbbbbbb"
    folder = tmp_path / "data" / "me" / "jobs" / job_id
    _write_job_json(folder, _valid_record(job_id))
    rebuild(book)
    # Check it's in jobs.json
    jobs = book.list()
    assert len(jobs) == 1
    assert jobs[0]["id"] == job_id


def test_rebuild_multiple_jobs(tmp_path: Path) -> None:
    """Multiple job folders are all processed."""
    book = _make_book(tmp_path)
    job_id1 = "j-11111111"
    job_id2 = "j-22222222"
    job_id3 = "j-33333333"
    folder1 = tmp_path / "data" / "me" / "jobs" / job_id1
    folder2 = tmp_path / "data" / "me" / "jobs" / job_id2
    folder3 = tmp_path / "data" / "me" / "jobs" / job_id3
    _write_job_json(folder1, _valid_record(job_id1, name="job1"))
    _write_job_json(folder2, _valid_record(job_id2, name="job2"))
    _write_job_json(folder3, _valid_record(job_id3, name="job3"))
    result = rebuild(book)
    assert len(result["restored"]) == 3
    ids = {r["id"] for r in result["restored"]}
    assert ids == {job_id1, job_id2, job_id3}


def test_rebuild_mixed_restored_kept_skipped(tmp_path: Path) -> None:
    """Test a mix of restored, kept, and skipped jobs."""
    book = _make_book(tmp_path)
    # Job to be restored
    job_id1 = "j-11111111"
    folder1 = tmp_path / "data" / "me" / "jobs" / job_id1
    _write_job_json(folder1, _valid_record(job_id1, name="restore"))
    # Job to be kept (already in jobs.json)
    job_id2 = "j-22222222"
    existing = _valid_record(job_id2, name="keep")
    book.save(existing)
    folder2 = tmp_path / "data" / "me" / "jobs" / job_id2
    _write_job_json(folder2, existing)
    # Job to be skipped (deleted)
    job_id3 = "j-33333333"
    book.records.tombstone(job_id3)
    folder3 = tmp_path / "data" / "me" / "jobs" / job_id3
    _write_job_json(folder3, _valid_record(job_id3, name="skip"))
    result = rebuild(book)
    assert len(result["restored"]) == 1
    assert result["restored"][0]["id"] == job_id1
    assert result["kept"] == [job_id2]
    assert len(result["skipped"]) == 1
    assert result["skipped"][0]["path"].endswith(job_id3 + "/job.json")