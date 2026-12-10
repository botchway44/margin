import json
from pathlib import Path

import pytest

from chatstore.jobrecords import JobRecords, RecordsDamaged


def test_deleted_normal(tmp_path: Path) -> None:
    """Normal case: tombstone adds ids, deleted returns them as a set."""
    jr = JobRecords(tmp_path)
    assert jr.deleted() == set()
    jr.tombstone("job-alpha")
    jr.tombstone("job-beta")
    assert jr.deleted() == {"job-alpha", "job-beta"}


def test_deleted_damaged_file(tmp_path: Path) -> None:
    """Edge case: corrupted deleted.json raises RecordsDamaged."""
    jr = JobRecords(tmp_path)
    jr.deleted_file.write_text("NOT JSON", encoding="utf-8")
    with pytest.raises(RecordsDamaged):
        jr.deleted()


def test_tombstone_salvages_damaged_file(tmp_path: Path) -> None:
    """Edge case: tombstone on a damaged file salvages readable job-id patterns and moves the corrupt file aside."""
    jr = JobRecords(tmp_path)
    # Write content that is not valid JSON but contains a salvageable job id pattern
    jr.deleted_file.write_text("broken {{{ j-12345678 garbage", encoding="utf-8")
    jr.tombstone("job-new")
    # The salvaged id plus the new one should be present
    assert jr.deleted() == {"j-12345678", "job-new"}
    # The corrupt file should have been moved aside
    corrupt_files = list(tmp_path.glob("deleted.corrupt-*.json"))
    assert len(corrupt_files) == 1


def test_approval_normal(tmp_path: Path) -> None:
    """Normal case: record_approval stores and approval retrieves fingerprint + signature."""
    jr = JobRecords(tmp_path)
    assert jr.approval("job-x") is None
    jr.record_approval("job-x", "fp-abc", "sig-123")
    assert jr.approval("job-x") == ("fp-abc", "sig-123")


def test_approval_damaged_file_returns_none(tmp_path: Path) -> None:
    """Edge case: damaged approvals.json is treated as lost; approval returns None."""
    jr = JobRecords(tmp_path)
    jr.approvals_file.write_text("CORRUPT", encoding="utf-8")
    assert jr.approval("job-x") is None


def test_approval_bad_input(tmp_path: Path) -> None:
    """Bad input: approval entry with non-string fields returns None."""
    jr = JobRecords(tmp_path)
    jr.approvals_file.write_text(
        json.dumps({"approvals": {"job-y": {"fingerprint": 123, "signature": "sig"}}}),
        encoding="utf-8",
    )
    assert jr.approval("job-y") is None
