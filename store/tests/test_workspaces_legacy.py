"""Workspaces slice W7 (docs/plans/workspaces.md 9.6): `--remove-legacy` takes away exactly the listed old folders, and only after four checks.

Every test builds a throwaway data folder (ws_legacy_fixture.py), applies the migration to it, then removes the legacy copies. Nothing here
touches ~/.margin or any real data folder, and no store is started.
"""

import json
import os
import zipfile
from pathlib import Path

import pytest
from ws_fixture import CS_ONE, JOB_MINE
from ws_legacy_fixture import Ready, make_backup, ready, snapshot

from chatstore import ed25519
from chatstore.approval import approve_message
from chatstore.instance import acquire_lock
from chatstore.workspaces_legacy import describe, remove_legacy
from chatstore.workspaces_legacy_checks import record_confirmation
from chatstore.workspaces_migrate import Refused, SimulatedCrash, dry_run, main

REMOVED = {
    "MIGRATED", "workspace.json", "chats", f"chats/{CS_ONE}", "chats/44444444-4444-4444-8444-444444444444",
    "chats/77777777-7777-4777-8777-777777777777", "chats/88888888-8888-4888-8888-888888888888",
    "episodes", "episodes/55555555-5555-4555-8555-555555555555", "episodes/search.sqlite",
    "memory/MOVED.txt", "memory/progress.md", "notebooks/search.sqlite",
    "notebooks/22222222-2222-4222-8222-222222222222", "notebooks/55555555-5555-4555-8555-555555555555", "notebooks/sched-j-836addf0-1700000000000",
    "outputs", "outputs/pool1.txt", "schedule-backups", "schedule-backups/jobs.json.pre-backfill", "schedule/approver.json.bak-pre-margin-key",
    "schedule/runs", "schedule/runs/j-ca7c4a00", "store.log", "workspaces/llama-ui-lab/work",
}
KEPT_BECAUSE_THEY_HOLD_FILES = ("notebooks/sched-j-ca7c4a00-1699999999999/log.jsonl", "memory/rules.md", "claude-run/extra.txt")
OWN_RECORD = ("migrations/workspaces-v1/report.md", "migrations/workspaces-v1/legacy.jsonl", "logs/workspaces.log")


@pytest.fixture
def rd(tmp_path: Path) -> Ready:
    return ready(tmp_path)


def go(rd: Ready, **kw):
    return remove_legacy(rd.fx.root, rd.plan_id, rd.backup, **kw)


def refused(rd: Ready, why: str, **kw) -> None:
    before = snapshot(rd.fx.root)
    with pytest.raises(Refused, match=why):
        remove_legacy(rd.fx.root, kw.pop("plan_id", rd.plan_id), kw.pop("backup", rd.backup), **kw)
    assert snapshot(rd.fx.root) == before  # a refusal changes nothing, not even a journal line


# ---- exactly the list -----------------------------------------------------------------------------------

def test_removes_exactly_the_listed_paths_and_nothing_else(rd: Ready):
    before = snapshot(rd.fx.root)
    outside = rd.elsewhere.read_bytes()
    result = go(rd)
    after = snapshot(rd.fx.root)
    assert set(before) - set(after) == REMOVED  # the full tree diff: these vanished, and only these
    assert {k for k in before if k in after and before[k] != after[k]} == {"prefs.json", "migrations/workspaces-v1/report.md"}
    assert set(after) - set(before) == {"logs", "logs/store.log", "logs/workspaces.log", "migrations/workspaces-v1/legacy.jsonl"}
    assert after["logs/store.log"] == before["store.log"]  # moved into logs/, not copied or changed
    assert all(p in after for p in KEPT_BECAUSE_THEY_HOLD_FILES)  # a folder with a real file is kept and named
    assert all(any(k.startswith(p) for k in result.kept) for p in ("notebooks/sched-j-ca7c4a00", "memory/rules.md", "claude-run/"))
    for path, value in before.items():  # every workspace, me/, schedule job file, database and chat file is byte-identical
        if path.startswith(("workspaces/", "me/", "schedule/jobs.json", "chats.db", "cache/")) and path not in REMOVED:
            assert after[path] == value, path
    assert rd.elsewhere.read_bytes() == outside  # memory/ linked into a repo: the link went, the repo's file did not
    assert json.loads((rd.fx.root / "prefs.json").read_text()) == {"Margin.theme": "dark", "LlamaUi.only": "kept", "Margin.keep": "1"}
    assert "Legacy removal" in (rd.fx.root / "migrations/workspaces-v1/report.md").read_text()
    assert "legacy-removed" in (rd.fx.root / "logs/workspaces.log").read_text()


def test_dry_run_lists_and_removes_nothing(rd: Ready):
    before = snapshot(rd.fx.root)
    result = go(rd, dry_run=True)
    assert snapshot(rd.fx.root) == before
    assert result.dry_run and not result.refusals
    assert {p.rstrip("/") for p in result.removed if not p.startswith("prefs.json")} == REMOVED - {"store.log"}
    text = describe(result)
    assert "nothing was changed" in text and "store.log -> logs/store.log" in text and "keep    memory/rules.md" in text


def test_dry_run_says_why_a_real_run_would_refuse(rd: Ready):
    before = snapshot(rd.fx.root)
    result = remove_legacy(rd.fx.root, None, None, dry_run=True)
    assert snapshot(rd.fx.root) == before
    assert len(result.refusals) >= 2 and any("backup" in r for r in result.refusals)


def test_asking_twice_changes_nothing_the_second_time(rd: Ready):
    go(rd)
    after_first, lines = snapshot(rd.fx.root), (rd.fx.root / "migrations/workspaces-v1/legacy.jsonl").read_text()
    again = go(rd)
    assert again.nothing_to_do and snapshot(rd.fx.root) == after_first
    assert (rd.fx.root / "migrations/workspaces-v1/legacy.jsonl").read_text() == lines  # not a line added


def test_a_zip_backup_works_too(rd: Ready, tmp_path: Path):
    zipped = tmp_path / "backups" / "data.zip"
    with zipfile.ZipFile(zipped, "w") as archive:
        for path in sorted(rd.fx.root.rglob("*")):
            if path.is_symlink():  # a link is stored as a link (zip -y)
                info = zipfile.ZipInfo(f"data/{path.relative_to(rd.fx.root)}")
                info.external_attr = 0o120777 << 16
                archive.writestr(info, os.readlink(path))
            elif path.is_file():
                archive.write(path, f"data/{path.relative_to(rd.fx.root)}")
    record_confirmation(rd.fx.root, rd.plan_id, zipped)
    assert remove_legacy(rd.fx.root, rd.plan_id, zipped).removed


def test_a_memory_file_equal_to_its_copy_in_me_goes_a_different_one_stays(rd: Ready):
    (rd.fx.root / "memory" / "same.md").write_text("one\n")
    (rd.fx.root / "me" / "same.md").write_text("one\n")
    (rd.fx.root / "memory" / "different.md").write_text("mine\n")
    (rd.fx.root / "me" / "different.md").write_text("other\n")
    backup = make_backup(rd.fx.root, rd.backup.parent / "second.tar.gz")
    record_confirmation(rd.fx.root, rd.plan_id, backup)
    remove_legacy(rd.fx.root, rd.plan_id, backup)
    assert not (rd.fx.root / "memory" / "same.md").exists() and (rd.fx.root / "memory" / "different.md").read_text() == "mine\n"


def test_the_old_key_backup_stays_when_an_approved_job_no_longer_verifies(rd: Ready):
    jobs = json.loads((rd.fx.root / "schedule" / "jobs.json").read_text())
    jobs[0]["approvalSig"] = ed25519.sign(bytes(32), approve_message(JOB_MINE, "other")).hex()
    (rd.fx.root / "schedule" / "jobs.json").write_text(json.dumps(jobs))
    backup = make_backup(rd.fx.root, rd.backup.parent / "second.tar.gz")
    record_confirmation(rd.fx.root, rd.plan_id, backup)
    result = remove_legacy(rd.fx.root, rd.plan_id, backup)
    assert (rd.fx.root / "schedule" / "approver.json.bak-pre-margin-key").is_file()
    assert any("approver.json.bak-pre-margin-key" in k for k in result.kept)


# ---- the refusals ---------------------------------------------------------------------------------------

def test_refuses_without_a_backup(rd: Ready):
    refused(rd, "backup is required", backup=None)


def test_refuses_a_backup_that_does_not_exist(rd: Ready, tmp_path: Path):
    refused(rd, "does not exist", backup=tmp_path / "nope.tar.gz")


def test_refuses_a_backup_that_cannot_be_read(rd: Ready, tmp_path: Path):
    junk = tmp_path / "backups" / "junk.tar.gz"
    junk.write_bytes(b"this is not an archive at all" * 50)
    record_confirmation(rd.fx.root, rd.plan_id, junk)
    refused(rd, "cannot be read", backup=junk)


def test_refuses_a_backup_cut_short(rd: Ready):
    data = rd.backup.read_bytes()
    rd.backup.write_bytes(data[: len(data) // 2])
    refused(rd, "cannot be read")


def test_refuses_a_backup_that_misses_a_file(rd: Ready):
    (rd.fx.root / "me" / "made-after-the-backup.md").write_text("new\n")  # the backup was taken before this
    refused(rd, "not a full archive")


def test_refuses_a_backup_whose_file_has_another_size(rd: Ready):
    (rd.fx.root / "me" / "rules.md").write_text("changed after the backup, and longer\n")
    refused(rd, "not a full archive")


def test_refuses_a_backup_inside_the_data_folder(rd: Ready):
    inside = rd.fx.root / "me" / "backup.tar.gz"
    inside.write_bytes(rd.backup.read_bytes())
    record_confirmation(rd.fx.root, rd.plan_id, inside)
    refused(rd, "OUTSIDE the data folder", backup=inside)


def test_refuses_when_the_migration_was_never_applied(tmp_path: Path):
    from ws_fixture import make_data

    fx = make_data(tmp_path)
    plan = dry_run(fx.root)
    backup = make_backup(fx.root, tmp_path / "b" / "data.tar.gz")
    with pytest.raises(Refused, match="has not been applied"):
        remove_legacy(fx.root, plan.plan_id, backup)


def test_refuses_when_the_apply_did_not_finish_clean(rd: Ready):
    journal = rd.fx.root / "migrations/workspaces-v1/journal.jsonl"
    lines = [json.loads(x) for x in journal.read_text().splitlines()]
    for line in lines:
        if line.get("t") == "finish":
            line["ok"] = False
    journal.write_text("\n".join(json.dumps(x) for x in lines) + "\n")
    backup = make_backup(rd.fx.root, rd.backup.parent / "second.tar.gz")
    record_confirmation(rd.fx.root, rd.plan_id, backup)
    refused(rd, "did not finish clean", backup=backup)


def test_refuses_after_a_rollback(rd: Ready):
    journal = rd.fx.root / "migrations/workspaces-v1/journal.jsonl"
    journal.write_text(journal.read_text() + json.dumps({"t": "rollback-begin"}) + "\n" + json.dumps({"t": "rolledback"}) + "\n")
    backup = make_backup(rd.fx.root, rd.backup.parent / "second.tar.gz")
    record_confirmation(rd.fx.root, rd.plan_id, backup)
    refused(rd, "rolled back", backup=backup)


def test_refuses_the_wrong_plan_id(rd: Ready):
    refused(rd, "not the plan that was applied", plan_id="0123456789ab")


def test_refuses_without_a_plan_id(rd: Ready):
    refused(rd, "say which migration", plan_id=None)


def test_refuses_without_the_in_app_confirmation(tmp_path: Path):
    rd = ready(tmp_path, confirmed=False)
    refused(rd, "has not confirmed this in the app")


def test_refuses_a_confirmation_made_for_another_backup(rd: Ready, tmp_path: Path):
    other = make_backup(rd.fx.root, tmp_path / "backups" / "other.tar.gz")
    refused(rd, "has not confirmed this in the app", backup=other)


def test_refuses_while_a_store_is_running(rd: Ready):
    lock = acquire_lock(rd.fx.root)
    try:
        with pytest.raises(Refused, match="store is running"):
            go(rd)
    finally:
        lock.release()
    assert go(rd).removed  # the same call works once it stopped


# ---- interrupted: killed after any journal line or any action, then run again ------------------------

@pytest.mark.parametrize("kind,at", [("line", n) for n in range(1, 21)] + [("action", n) for n in range(1, 10)])
def test_killed_part_way_then_run_again_ends_the_same(tmp_path: Path, kind: str, at: int):
    straight = ready(tmp_path / "a")
    go(straight)
    want = {k: v for k, v in snapshot(straight.fx.root).items() if k not in OWN_RECORD and not k.startswith("migrations/")}  # two separately built folders differ in timestamps and base paths:
    keep_values = ("prefs.json", "logs/store.log", "me/rules.md")  # so compare every path, and the bytes of the files the removal itself touches
    broken = ready(tmp_path / "b")
    key = "crash_after_line" if kind == "line" else "crash_after_action"
    with pytest.raises(SimulatedCrash):
        go(broken, **{key: at})
    go(broken)
    got = {k: v for k, v in snapshot(broken.fx.root).items() if k not in OWN_RECORD and not k.startswith("migrations/")}
    assert set(got) == set(want)
    assert {k: got[k] for k in keep_values} == {k: want[k] for k in keep_values}
    assert go(broken).nothing_to_do


# ---- the command line --------------------------------------------------------------------------------------

def test_command_line_dry_run_then_real_run(rd: Ready, capsys: pytest.CaptureFixture[str]):
    args = ["--data-dir", str(rd.fx.root), "--remove-legacy", "--backup", str(rd.backup), "--confirm", rd.plan_id]
    assert main([*args, "--dry-run"]) == 0 and "dry run: nothing was changed" in capsys.readouterr().out
    assert (rd.fx.root / "MIGRATED").exists()
    assert main(args) == 0 and "done:" in capsys.readouterr().out
    assert not (rd.fx.root / "MIGRATED").exists()


def test_command_line_refusal_exits_2_in_plain_words(rd: Ready, capsys: pytest.CaptureFixture[str]):
    assert main(["--data-dir", str(rd.fx.root), "--remove-legacy", "--confirm", rd.plan_id]) == 2
    assert "refused: a backup is required" in capsys.readouterr().err


def test_a_test_never_touches_the_real_data_folder(monkeypatch: pytest.MonkeyPatch, tmp_path: Path):
    monkeypatch.setenv("HOME", str(tmp_path))
    (tmp_path / ".margin").mkdir()
    with pytest.raises(Refused, match="real data folder"):
        remove_legacy(Path(os.path.expanduser("~/.margin")), "x", None)


@pytest.mark.parametrize("at", range(1, 10))
def test_every_step_is_written_down_before_it_is_done(rd: Ready, at: int):
    """Killed after the Nth action but before its done line: the journal already holds that step's intent, and no done line for it."""
    with pytest.raises(SimulatedCrash):
        go(rd, crash_after_action=at)
    lines = [json.loads(x) for x in (rd.fx.root / "migrations/workspaces-v1/legacy.jsonl").read_text().splitlines()]
    assert [x["op"] for x in lines if x["t"] == "intent"][-1:] != [] and sum(x["t"] == "intent" for x in lines) == at
    assert sum(x["t"] == "done" for x in lines) == at - 1
