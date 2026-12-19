import pytest
from pathlib import Path
from unittest.mock import patch, MagicMock
from chatstore.jobparent import backfill_parents, main
from chatstore.db import Store
from chatstore.schedule import JobBook


def test_backfill_parents_normal_case(tmp_path):
    db_path = str(tmp_path / "test.db")
    store = Store(db_path)

    conv_id = "chat123"
    job_id = "job123"
    msg_id = "msg1"
    tool_msg_id = "tool1"

    tool_msg = {
        "id": tool_msg_id,
        "convId": conv_id,
        "role": "tool",
        "parent": msg_id,
        "content": f"Created job {job_id}",
    }
    call_msg = {
        "id": msg_id,
        "convId": conv_id,
        "role": "assistant",
        "toolCalls": "schedule_create",
    }

    store.messages_containing = MagicMock(return_value=[tool_msg])
    store.get_many = MagicMock(side_effect=lambda coll, ids: [call_msg] if coll == "messages" else [{"id": conv_id, "name": "Test Chat"}])

    jobs = [{"id": job_id, "name": "Test Job"}]
    result = backfill_parents(store, jobs)

    assert job_id in result
    assert result[job_id] == conv_id


def test_backfill_parents_skips_system_and_task_jobs(tmp_path):
    db_path = str(tmp_path / "test.db")
    store = Store(db_path)

    conv_id = "chat456"
    job_id = "job456"
    msg_id = "msg2"
    tool_msg_id = "tool2"

    tool_msg = {
        "id": tool_msg_id,
        "convId": conv_id,
        "role": "tool",
        "parent": msg_id,
        "content": f"Created job {job_id}",
    }
    call_msg = {
        "id": msg_id,
        "convId": conv_id,
        "role": "assistant",
        "toolCalls": "schedule_create",
    }

    store.messages_containing = MagicMock(return_value=[tool_msg])
    store.get_many = MagicMock(side_effect=lambda coll, ids: [call_msg] if coll == "messages" else [{"id": conv_id, "name": "Another Chat"}])

    jobs = [
        {"id": "job1", "system": True},
        {"id": "job2", "task": True},
        {"id": job_id},
    ]

    result = backfill_parents(store, jobs)

    assert len(result) == 1
    assert job_id in result


def test_backfill_parents_edge_case_no_parent_found(tmp_path):
    db_path = str(tmp_path / "test.db")
    store = Store(db_path)

    store.messages_containing = MagicMock(return_value=[])

    jobs = [{"id": "job789", "name": "Orphan Job"}]
    result = backfill_parents(store, jobs)

    assert result == {}


def test_backfill_parents_edge_case_already_has_parent(tmp_path):
    db_path = str(tmp_path / "test.db")
    store = Store(db_path)

    jobs = [{"id": "job999", "parent": "existing_parent"}]
    result = backfill_parents(store, jobs)

    assert result == {}


def test_main_dry_run(tmp_path):
    db_path = str(tmp_path / "test.db")
    schedule_dir = tmp_path / "schedule"
    schedule_dir.mkdir()

    job_id = "jobmain"
    conv_id = "chatmain"
    msg_id = "msgmain"
    tool_msg_id = "toolmain"

    tool_msg = {
        "id": tool_msg_id,
        "convId": conv_id,
        "role": "tool",
        "parent": msg_id,
        "content": f"Created job {job_id}",
    }
    call_msg = {
        "id": msg_id,
        "convId": conv_id,
        "role": "assistant",
        "toolCalls": "schedule_create",
    }

    mock_store = MagicMock()
    mock_store.messages_containing = MagicMock(return_value=[tool_msg])
    mock_store.get_many = MagicMock(side_effect=lambda coll, ids: [call_msg] if coll == "messages" else [{"id": conv_id, "name": "Main Chat"}])

    mock_book = MagicMock()
    mock_book.list = MagicMock(return_value=[{"id": job_id, "name": "Main Job", "schedule": "daily"}])

    with patch("chatstore.jobparent.Store", return_value=mock_store), \
         patch("chatstore.schedule.JobBook", return_value=mock_book):
        result = main(["--db", db_path, "--schedule-dir", str(schedule_dir)])

    assert result == 0


def test_main_bad_input_missing_db(tmp_path):
    schedule_dir = tmp_path / "schedule"
    schedule_dir.mkdir()

    with pytest.raises(SystemExit):
        main(["--schedule-dir", str(schedule_dir)])
