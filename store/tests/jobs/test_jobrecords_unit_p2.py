import json
from pathlib import Path

import pytest

from chatstore.jobrecords import JobRecords


def test_record_approval_and_exists(tmp_path):
    jr = JobRecords(tmp_path)
    assert jr.exists() is False

    jr.record_approval("job1", "fp123", "sig456")

    assert jr.exists() is True
    assert jr.approval("job1") == ("fp123", "sig456")


def test_record_approval_overwrites_previous(tmp_path):
    jr = JobRecords(tmp_path)
    jr.record_approval("job1", "fp_old", "sig_old")
    jr.record_approval("job1", "fp_new", "sig_new")

    assert jr.approval("job1") == ("fp_new", "sig_new")


def test_forget_approval_removes_entry(tmp_path):
    jr = JobRecords(tmp_path)
    jr.record_approval("job1", "fp1", "sig1")
    jr.record_approval("job2", "fp2", "sig2")

    jr.forget_approval("job1")

    assert jr.approval("job1") is None
    assert jr.approval("job2") == ("fp2", "sig2")


def test_forget_approval_nonexistent_job_is_noop(tmp_path):
    jr = JobRecords(tmp_path)
    jr.record_approval("job1", "fp1", "sig1")

    jr.forget_approval("nonexistent")

    assert jr.approval("job1") == ("fp1", "sig1")


def test_forget_approval_last_entry_leaves_empty_file(tmp_path):
    jr = JobRecords(tmp_path)
    jr.record_approval("job1", "fp1", "sig1")

    jr.forget_approval("job1")

    assert jr.exists() is True
    assert jr.approval("job1") is None
    data = json.loads((tmp_path / "approvals.json").read_text())
    assert data == {"approvals": {}}


def test_exists_false_when_no_file(tmp_path):
    jr = JobRecords(tmp_path)
    assert jr.exists() is False
