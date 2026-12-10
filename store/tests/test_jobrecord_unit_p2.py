from chatstore.jobrecord import restorable


def _base_record(**overrides):
    rec = {
        "id": "job1",
        "name": "Test Job",
        "prompt": "Do something",
        "schedule": "daily",
        "created": 1000.0,
        "access": [{"role": "user"}],
        "tools": None,
        "enabled": True,
        "report": "always",
        "lastRun": 2000.0,
        "lastStatus": "ok",
        "lastAnswer": "some answer",
        "runs": 5,
        "failures": 1,
        "pausedByFailure": False,
        "approvedFingerprint": "fp1",
        "approvalSig": "sig1",
    }
    rec.update(overrides)
    return rec


def test_restorable_normal_case(tmp_path):
    record = _base_record()
    result = restorable(
        record,
        parent="parent_job",
        approval=("fp1", "sig1"),
        builtin=(("builtin_id", "builtin_sys"),),
        report_modes=("always", "never"),
    )
    assert result["id"] == "job1"
    assert result["name"] == "Test Job"
    assert result["prompt"] == "Do something"
    assert result["schedule"] == "daily"
    assert result["created"] == 1000.0
    assert result["access"] == [{"role": "user"}]
    assert result["enabled"] is True
    assert result["pausedByFailure"] is False
    assert result["report"] == "always"
    assert result["task"] is None
    assert result["parent"] == "parent_job"
    assert result["nextRun"] is None
    assert result["lastRun"] == 2000.0
    assert result["lastStatus"] == "ok"
    assert result["lastAnswer"] == ""
    assert result["runs"] == 5
    assert result["failures"] == 1
    assert result["approved"] is True
    assert result["approvedFingerprint"] == "fp1"
    assert result["approvalSig"] == "sig1"


def test_restorable_tools_and_invalid_report(tmp_path):
    record = _base_record(tools={"tool1": {}}, report="bogus_mode", lastStatus=None)
    result = restorable(
        record,
        parent=None,
        approval=None,
        builtin=(("builtin_id", "builtin_sys"),),
        report_modes=("always", "never"),
    )
    assert result["tools"] == {"tool1": {}}
    assert "access" not in result
    assert result["report"] == "always"
    assert result["lastStatus"] is None
    assert result["parent"] is None
    assert result["approved"] is False


def test_restorable_paused_by_failure(tmp_path):
    record = _base_record(enabled=True, pausedByFailure=True)
    result = restorable(
        record,
        parent=None,
        approval=None,
        builtin=(("bid", "bsys"),),
        report_modes=("always",),
    )
    assert result["enabled"] is False
    assert result["pausedByFailure"] is True


def test_restorable_builtin_system_set(tmp_path):
    record = _base_record(id="builtin_id", system="builtin_sys")
    result = restorable(
        record,
        parent=None,
        approval=None,
        builtin=(("builtin_id", "builtin_sys"),),
        report_modes=("always",),
    )
    assert result["system"] == "builtin_sys"


def test_restorable_bad_input_missing_fields(tmp_path):
    record = {"id": "job1", "name": "X", "prompt": "P", "schedule": "S", "created": 1.0, "access": [], "enabled": False}
    result = restorable(
        record,
        parent=None,
        approval=None,
        builtin=(("bid", "bsys"),),
        report_modes=("always",),
    )
    assert result["runs"] == 0
    assert result["failures"] == 0
    assert result["lastRun"] is None
    assert result["lastStatus"] is None
    assert result["report"] == "always"
    assert result["enabled"] is False
