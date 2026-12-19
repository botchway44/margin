import pytest
from chatstore.jobrecord import is_number, check_record


def test_is_number_normal():
    assert is_number(42) is True
    assert is_number(3.14) is True
    assert is_number(0) is True
    assert is_number(-1) is True


def test_is_number_edge_cases():
    assert is_number(True) is False
    assert is_number(False) is False
    assert is_number("42") is False
    assert is_number(None) is False


def test_check_record_valid():
    job = {
        "id": "folder1",
        "name": "my job",
        "prompt": "do something",
        "schedule": "daily",
        "created": 1000.0,
        "access": [{"tool": "a"}],
    }
    assert check_record(job, "folder1") is None


def test_check_record_not_dict():
    assert check_record("not a dict", "folder1") == "it is not a job record"


def test_check_record_id_mismatch():
    job = {
        "id": "wrong_id",
        "name": "my job",
        "prompt": "do something",
        "schedule": "daily",
        "created": 1000.0,
        "access": [{"tool": "a"}],
    }
    assert check_record(job, "folder1") == "the id inside does not match the folder's name"


def test_check_record_missing_field():
    job = {
        "id": "folder1",
        "name": "",
        "prompt": "do something",
        "schedule": "daily",
        "created": 1000.0,
        "access": [{"tool": "a"}],
    }
    assert check_record(job, "folder1") == "'name' is missing or not text"
