"""Workspaces slice W7 (docs/plans/workspaces.md 9.6): `--remove-legacy` takes away exactly the listed old folders, and only after four checks.

Every test builds a throwaway data folder (ws_legacy_fixture.py), applies the migration to it, then removes the legacy copies. Nothing here
touches ~/.margin or any real data folder, and no store is started.
"""

import json
import os
import shutil
import stat
import tarfile
import zipfile
from pathlib import Path

import pytest
from ws_fixture import CS_ONE, JOB_MINE, write
from ws_legacy_fixture import Ready, make_backup, ready, snapshot

from chatstore import ed25519
from chatstore.approval import approve_message
from chatstore.instance import acquire_lock
from chatstore.workspaces_legacy import describe, remove_legacy
from chatstore.workspaces_legacy_steps import same_file, same_setting
from chatstore.workspaces_legacy_checks import check_backup, record_confirmation
from chatstore.workspaces_migrate import Refused, SimulatedCrash, dry_run, main

REMOVED = {
    "MIGRATED", "chats", f"chats/{CS_ONE}", "chats/44444444-4444-4444-8444-444444444444",
    "chats/77777777-7777-4777-8777-777777777777", "chats/88888888-8888-4888-8888-888888888888",
    "episodes", "episodes/55555555-5555-4555-8555-555555555555", "episodes/search.sqlite",
    "memory/MOVED.txt", "memory/progress.md", "notebooks/search.sqlite",
    "notebooks/22222222-2222-4222-8222-222222222222", "notebooks/55555555-5555-4555-8555-555555555555", "notebooks/sched-j-836addf0-1700000000000",
    "outputs", "outputs/pool1.txt", "schedule-backups", "schedule-backups/jobs.json.pre-backfill", "schedule/approver.json.bak-pre-margin-key",
    "schedule/runs/j-ca7c4a00", "store.log", "workspaces/llama-ui-lab/work",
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
    assert set(after) - set(before) == {"logs", "logs/store.log", "logs/workspaces.log", "migrations/workspaces-v1/legacy.jsonl", "prefs.json.before-legacy"}
    assert after["logs/store.log"] == before["store.log"]  # moved into logs/, not copied or changed
    assert all(p in after for p in KEPT_BECAUSE_THEY_HOLD_FILES)  # a folder with a real file is kept and named
    assert all(any(k.startswith(p) for k in result.kept) for p in ("notebooks/sched-j-ca7c4a00", "memory/rules.md", "claude-run/"))
    for path, value in before.items():  # every workspace, me/, schedule job file, database and chat file is byte-identical
        if path.startswith(("workspaces/", "me/", "schedule/jobs.json", "chats.db", "cache/")) and path not in REMOVED:
            assert after[path] == value, path
    assert after["workspace.json"] == before["workspace.json"]  # the store and the desktop app still read and write it: never removed
    assert rd.elsewhere.read_bytes() == outside  # memory/ linked into a repo: the link went, the repo's file did not
    assert json.loads((rd.fx.root / "prefs.json").read_text()) == {"Margin.theme": "dark", "LlamaUi.theme": "light", "LlamaUi.only": "kept", "Margin.keep": "1", "Margin.cfg": "{\"a\": 1}"}  # only equal twins went
    assert (rd.fx.root / "prefs.json.before-legacy").stat().st_mode & 0o777 == 0o600 == (rd.fx.root / "prefs.json").stat().st_mode & 0o777
    assert "LlamaUi.theme" in json.loads((rd.fx.root / "prefs.json.before-legacy").read_text()) and any("LlamaUi.theme" in k for k in result.kept)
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


# ---- hostile folders (the Opus review of PR 185): every one used to lose or hide data ----------------------

def rebackup(rd: Ready) -> Path:
    os.remove(rd.backup)
    backup = make_backup(rd.fx.root, rd.backup)
    record_confirmation(rd.fx.root, rd.plan_id, backup)
    return backup


def test_the_mcp_server_list_in_the_old_key_is_kept(rd: Ready):
    path = rd.fx.root / "prefs.json"
    data = json.loads(path.read_text())
    data["Margin.config"] = json.dumps({"theme": "x"})
    data["LlamaUi.config"] = json.dumps({"mcpServers": {"fs": {"url": "http://127.0.0.1:9/mcp"}}})
    path.write_text(json.dumps(data))
    rebackup(rd)
    result = go(rd)
    assert json.loads(path.read_text())["LlamaUi.config"] == data["LlamaUi.config"]  # toolsources/mcp.py still reads it from here
    assert any("LlamaUi.config" in k for k in result.kept)


def test_only_the_top_level_moved_note_goes(rd: Ready):
    write(rd.fx.root / "memory" / "proj" / "MOVED.txt", "ONLY COPY of my notes\n")
    rebackup(rd)
    go(rd)
    assert (rd.fx.root / "memory" / "proj" / "MOVED.txt").read_text() == "ONLY COPY of my notes\n" and not (rd.fx.root / "memory" / "MOVED.txt").exists()


def test_a_copy_that_is_the_same_file_by_another_name_is_not_a_second_copy(rd: Ready):
    write(rd.fx.root / "memory" / "topics" / "a.md", "ONLY COPY\n")
    os.symlink("../memory/topics", rd.fx.root / "me" / "topics")
    rebackup(rd)
    go(rd)
    assert (rd.fx.root / "memory" / "topics" / "a.md").read_text() == "ONLY COPY\n"


def test_a_pool_that_links_back_to_the_old_one_is_not_a_second_copy(rd: Ready):
    shutil.rmtree(rd.fx.root / "cache" / "outputs")
    os.symlink("../outputs", rd.fx.root / "cache" / "outputs")
    rebackup(rd)
    go(rd)
    assert (rd.fx.root / "outputs" / "pool1.txt").read_text() == "pool\n"


def test_a_folder_that_cannot_be_read_stops_the_full_backup_check(rd: Ready):
    locked = rd.fx.root / "me" / "locked"
    write(locked / "x.md", "not in the backup\n")
    os.chmod(locked, 0)
    try:
        with pytest.raises(Refused, match="cannot be read"):
            check_backup(rd.fx.root, rd.backup, full=True)
    finally:
        os.chmod(locked, 0o755)


def test_a_file_changed_after_the_backup_with_the_same_size_and_an_older_look_is_caught(rd: Ready):
    target = rd.fx.root / "me" / "rules.md"
    stat = target.stat()
    target.write_text("X" * stat.st_size)  # same size, different bytes
    os.utime(target, (stat.st_atime, stat.st_mtime + 3600))
    refused(rd, "not a full archive")


def test_a_replaced_backup_file_is_noticed_even_on_a_rerun(rd: Ready):
    with pytest.raises(SimulatedCrash):
        go(rd, crash_after_action=2)  # the full check passed once, then the run was killed
    other = make_backup(rd.fx.root, rd.backup.parent / "x.tar.gz")  # a different archive of the folder as it is now (store stopped)
    os.replace(other, rd.backup)  # put it at the SAME path
    with pytest.raises(Refused, match="not the one the person confirmed"):
        go(rd)


def test_hard_links_are_not_a_reason_to_refuse_and_never_a_second_copy(rd: Ready):
    write(rd.fx.root / "me" / "hl.md", "rules\n")
    os.link(rd.fx.root / "me" / "hl.md", rd.fx.root / "memory" / "hl2.md")
    rebackup(rd)  # tar stores the second name as a link entry with no size
    result = go(rd)
    assert (rd.fx.root / "me" / "hl.md").read_text() == "rules\n"
    assert not (rd.fx.root / "memory" / "hl2.md").exists() or any("hl2.md" in k for k in result.kept)


def test_links_to_other_places_are_unlinked_never_followed_and_real_files_stay(rd: Ready, tmp_path: Path):
    home = tmp_path / "home"
    write(home / "precious.txt", "p\n")
    os.symlink(home, rd.fx.root / "chats" / "evil")
    os.symlink(rd.fx.root / "workspaces", rd.fx.root / "notebooks" / "ws-link")
    write(rd.fx.root / "chats" / "realchat" / "only.md", "only\n")
    write(rd.fx.root / "notebooks" / "nbchat" / "only.jsonl", "only\n")
    rebackup(rd)
    kept = snapshot(rd.fx.root / "workspaces")
    go(rd)
    assert (home / "precious.txt").exists() and (rd.fx.root / "chats" / "realchat" / "only.md").exists() and (rd.fx.root / "notebooks" / "nbchat" / "only.jsonl").exists()
    assert {k: v for k, v in snapshot(rd.fx.root / "workspaces").items() if k != "llama-ui-lab/work"} == {k: v for k, v in kept.items() if k != "llama-ui-lab/work"}


def test_the_runs_folder_itself_stays(rd: Ready):
    go(rd)
    assert (rd.fx.root / "schedule" / "runs").is_dir() and not list((rd.fx.root / "schedule" / "runs").iterdir())  # 9.6 lists only the links in it


def test_dry_run_flag_is_refused_without_remove_legacy(rd: Ready, capsys: pytest.CaptureFixture[str]):
    for mode in ("--apply", "--rollback"):
        assert main(["--data-dir", str(rd.fx.root), mode, "--dry-run"]) == 2
        assert "--dry-run only goes with --remove-legacy" in capsys.readouterr().err


def test_a_rerun_with_a_different_archive_at_the_same_path_is_checked_in_full_again(rd: Ready, tmp_path: Path):
    with pytest.raises(SimulatedCrash):
        go(rd, crash_after_action=2)
    thin = tmp_path / "thin" / "data"
    thin.mkdir(parents=True)
    os.replace(make_backup(thin, tmp_path / "thin.tar.gz"), rd.backup)  # a valid archive that holds almost nothing, at the old path
    record_confirmation(rd.fx.root, rd.plan_id, rd.backup)  # even confirmed again
    with pytest.raises(Refused, match="not a full archive"):
        go(rd)


# ---- the second review (PR 185): hostile cases, each red before its fix ---------------------------------------

def test_a_killed_run_finished_later_refuses_a_file_made_after_the_backup(rd: Ready):
    with pytest.raises(SimulatedCrash):
        go(rd, crash_after_action=1)
    new = rd.fx.root / "schedule-backups" / "made-after-backup.json"
    write(new, "precious, never archived\n")
    with pytest.raises(Refused, match="not a full archive"):
        go(rd)
    assert new.read_text() == "precious, never archived\n"


def test_a_finished_run_is_checked_in_full_again_when_something_new_appears(rd: Ready):
    go(rd)
    new = rd.fx.root / "schedule-backups" / "later.json"
    write(new, "made weeks later\n")
    with pytest.raises(Refused, match="not a full archive"):
        go(rd)
    assert new.exists()


def test_the_global_workspace_file_written_after_a_run_survives_a_rerun(rd: Ready):
    go(rd)
    ws = rd.fx.root / "workspace.json"
    write(ws, json.dumps({"path": "/Users/x/proj", "recent": ["/Users/x/proj"]}))  # the desktop menu writes it
    assert go(rd).nothing_to_do and ws.exists()


@pytest.mark.parametrize("kind", [tarfile.LNKTYPE, tarfile.SYMTYPE])
def test_a_link_entry_in_the_archive_is_not_a_backup_of_a_real_file(rd: Ready, tmp_path: Path, kind: bytes):
    root, bad = rd.fx.root, tmp_path / "backups" / "bad.tar"
    with tarfile.open(bad, "w") as tar:
        for current, dirs, files in os.walk(root):
            for name in [*files, *[d for d in dirs if (Path(current) / d).is_symlink()]]:  # links to folders too, so only the file below is in question
                full = Path(current) / name
                rel = str(full.relative_to(root.parent))
                if rel == f"{root.name}/schedule-backups/jobs.json.pre-backfill":
                    info = tarfile.TarInfo(rel)
                    info.type, info.linkname = kind, "nowhere/at/all"
                    tar.addfile(info)
                else:
                    tar.add(full, arcname=rel, recursive=False)
    record_confirmation(root, rd.plan_id, bad)
    with pytest.raises(Refused, match="not a full archive"):
        remove_legacy(root, rd.plan_id, bad)


def test_a_real_hard_link_in_the_folder_is_backed_up_by_its_link_entry(rd: Ready):
    write(rd.fx.root / "me" / "h.md", "h\n")
    os.link(rd.fx.root / "me" / "h.md", rd.fx.root / "memory" / "h.md")
    rebackup(rd)  # tar stores the second name as a hard link entry whose target IS in the archive
    go(rd)
    assert (rd.fx.root / "me" / "h.md").read_text() == "h\n"


def test_same_file_sees_one_file_under_two_names_even_by_case(tmp_path: Path):
    write(tmp_path / "memory" / "a.md", "x\n")
    try:
        os.symlink("MEMORY", tmp_path / "me")
        if not (tmp_path / "MEMORY").exists():
            pytest.skip("this disk tells upper and lower case apart")
    except OSError:
        pytest.skip("no links")
    assert not same_file(tmp_path / "memory" / "a.md", tmp_path / "me" / "a.md")


def test_a_case_variant_pool_link_never_deletes_the_only_copy(rd: Ready):
    shutil.rmtree(rd.fx.root / "cache" / "outputs")
    os.symlink("../OUTPUTS", rd.fx.root / "cache" / "outputs")
    rebackup(rd)
    go(rd)
    assert (rd.fx.root / "outputs" / "pool1.txt").exists() or (rd.fx.root / "cache" / "outputs" / "pool1.txt").exists()


def test_a_stale_loose_temp_file_cannot_make_prefs_readable_by_others(rd: Ready):
    os.chmod(rd.fx.root / "prefs.json", 0o600)
    stale = rd.fx.root / "prefs.json.tmp"
    stale.write_text("stale")
    os.chmod(stale, 0o644)
    rebackup(rd)
    go(rd)
    assert stat.S_IMODE((rd.fx.root / "prefs.json").stat().st_mode) == 0o600 == stat.S_IMODE((rd.fx.root / "prefs.json.before-legacy").stat().st_mode)


def test_true_and_1_are_not_the_same_setting():
    assert not same_setting("true", "1") and not same_setting("1", "1.0") and same_setting('{"a":1,"b":2}', '{"b": 2, "a": 1}')


def test_a_folder_that_can_be_listed_but_not_entered_is_a_clean_refusal(rd: Ready):
    locked = rd.fx.root / "me" / "locked"
    write(locked / "secret.md", "s\n")
    rebackup(rd)
    os.chmod(locked, 0o444)
    try:
        with pytest.raises(Refused, match="cannot be read"):
            go(rd)
    finally:
        os.chmod(locked, 0o755)


def test_the_archive_is_fingerprinted_in_the_same_read_that_lists_it(rd: Ready):
    from chatstore.workspaces_legacy_checks import file_id, open_backup

    assert open_backup(rd.fx.root, rd.backup).identity == file_id(rd.backup)


def test_a_link_stored_as_the_file_it_points_to_is_not_a_backup_of_the_link(rd: Ready, tmp_path: Path):
    deref = tmp_path / "backups" / "deref.tar.gz"
    with tarfile.open(deref, "w:gz", dereference=True) as tar:  # tar -h: every link is archived as a copy of its target
        tar.add(rd.fx.root, arcname=rd.fx.root.name)
    record_confirmation(rd.fx.root, rd.plan_id, deref)
    from chatstore.workspaces_legacy_checks import lacking_in, open_backup

    assert any("a symlink on disk, a file in the archive" in why for why in lacking_in(rd.fx.root, open_backup(rd.fx.root, deref).held))
    with pytest.raises(Refused, match="not a full archive"):
        remove_legacy(rd.fx.root, rd.plan_id, deref)


# ---- third review ---------------------------------------------------------------------------------------------

def test_a_hard_link_broken_after_the_backup_by_a_same_size_newer_file_is_refused(rd: Ready):
    import time

    a, b = rd.fx.root / "schedule-backups" / "a.json", rd.fx.root / "schedule-backups" / "b.json"
    write(a, "old\n")
    os.link(a, b)
    rebackup(rd)
    time.sleep(3)
    b.unlink()
    write(b, "NEW\n")  # same size, new file, newer time: never backed up
    with pytest.raises(Refused, match="not a full archive"):
        go(rd)
    assert b.read_text() == "NEW\n"


def test_the_journal_is_never_written_through_a_link(rd: Ready, tmp_path: Path):
    aim = tmp_path / "elsewhere.txt"
    aim.write_text("not mine\n")
    os.symlink(aim, rd.fx.root / "migrations/workspaces-v1/legacy.jsonl")
    with pytest.raises(Refused, match="link"):
        go(rd)
    assert aim.read_text() == "not mine\n"


def test_the_journal_folder_may_not_be_a_link(tmp_path: Path):
    from chatstore.workspaces_migrate import Journal

    real = tmp_path / "real"
    real.mkdir()
    os.symlink(real, tmp_path / "door")
    with pytest.raises(Refused, match="is a link"):
        Journal(tmp_path / "door" / "legacy.jsonl").write({"t": "begin"})
    assert not list(real.iterdir())


def test_a_backup_inside_the_folder_under_another_spelling_of_its_name_is_refused(rd: Ready):
    shout = rd.fx.root.parent / rd.fx.root.name.upper()
    if not shout.exists():
        pytest.skip("this disk tells upper and lower case apart")
    inside = rd.fx.root / "me" / "b.tar.gz"
    shutil.copy(rd.backup, inside)
    with pytest.raises(Refused, match="OUTSIDE"):
        check_backup(rd.fx.root, shout / "me" / "b.tar.gz", full=False)


def test_a_backup_reached_through_a_link_into_the_folder_is_refused(rd: Ready, tmp_path: Path):
    inside = rd.fx.root / "me" / "b.tar.gz"
    shutil.copy(rd.backup, inside)
    link = tmp_path / "door"
    os.symlink(rd.fx.root, link)
    with pytest.raises(Refused, match="OUTSIDE"):
        check_backup(rd.fx.root, link / "me" / "b.tar.gz", full=False)
