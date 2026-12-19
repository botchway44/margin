import os
from chatstore.launchagent import Launchd


def test_is_own_job_true_when_xpc_matches(tmp_path):
    os.environ["XPC_SERVICE_NAME"] = "com.example.myjob"
    ld = Launchd(label="com.example.myjob", directory=tmp_path)
    assert ld.is_own_job() is True


def test_is_own_job_false_when_xpc_differs(tmp_path):
    os.environ["XPC_SERVICE_NAME"] = "com.other.job"
    ld = Launchd(label="com.example.myjob", directory=tmp_path)
    assert ld.is_own_job() is False


def test_is_own_job_false_when_xpc_unset(tmp_path, monkeypatch):
    monkeypatch.delenv("XPC_SERVICE_NAME", raising=False)
    ld = Launchd(label="com.example.myjob", directory=tmp_path)
    assert ld.is_own_job() is False


def test_is_own_job_false_when_xpc_empty(tmp_path):
    os.environ["XPC_SERVICE_NAME"] = ""
    ld = Launchd(label="", directory=tmp_path)
    assert ld.is_own_job() is False
