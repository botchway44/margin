"""Workspaces slice W1 (docs/plans/workspaces.md sections 4, 9, 10): the one-time, verified migration of the data folder.

Every test runs on a throwaway folder shaped like the real data folder (ws_fixture.py). Nothing here reads or writes ~/.margin.
"""

import json
import shutil
import sqlite3
from pathlib import Path

import pytest
from ws_fixture import (
    CS_ONE,
    CS_TWO,
    EMPTY,
    JOB_FREE,
    JOB_MINE,
    NOTES_TEXT,
    OLD_NAME,
    ORPHANS,
    OWN_FOLDER,
    PLAIN,
    RUN_FREE,
    RUN_LOST,
    RUN_MINE,
    TASK,
    Fixture,
    conversations,
    make_data,
    sha,
    tree_hash,
)

from chatstore.chatdirs import ChatDirs
from chatstore.instance import acquire_lock
from chatstore.workspaces_migrate import Refused, SimulatedCrash, apply, build_plan, dry_run, main, rollback


@pytest.fixture
def fx(tmp_path: Path) -> Fixture:
    return make_data(tmp_path)


def run_apply(fx: Fixture, **kw):
    plan = dry_run(fx.root)
    return apply(fx.root, confirm=plan.plan_id, **kw)


# ---- the dry run changes nothing ------------------------------------------------------------------------

def test_dry_run_changes_nothing(fx: Fixture):
    before, convs = tree_hash(fx.root), conversations(fx.root)
    plan = dry_run(fx.root)
    assert tree_hash(fx.root) == before  # every file, folder and link outside the migration's own record
    assert conversations(fx.root) == convs
    assert plan.plan_id and plan.ops
    record = fx.root / "migrations" / "workspaces-v1"
    assert (record / "plan.json").is_file() and (record / "report.md").is_file()
    assert "dry run" in (record / "report.md").read_text().lower()
    assert not (record / "journal.jsonl").exists() and not list(record.glob("chats.db.before*"))


def test_dry_run_leaves_a_wal_database_alone(fx: Fixture):
    """A live database has -wal and -shm files; reading it must not create, change or checkpoint any of them."""
    import sqlite3

    keep = sqlite3.connect(fx.root / "chats.db")  # a connection left open keeps the -wal file around
    keep.execute("PRAGMA journal_mode=WAL")
    keep.execute("INSERT OR REPLACE INTO docs (tbl, id, data) VALUES ('conversations', 'z1', '{\"id\": \"z1\", \"name\": \"late\"}')")
    keep.commit()
    names = sorted(p.name for p in fx.root.glob("chats.db*"))
    sizes = {p.name: p.stat().st_size for p in fx.root.glob("chats.db*")}
    dry_run(fx.root)
    assert sorted(p.name for p in fx.root.glob("chats.db*")) == names
    assert {p.name: p.stat().st_size for p in fx.root.glob("chats.db*")} == sizes
    keep.close()


def test_the_plan_names_what_the_real_listing_shows(fx: Fixture):
    plan = build_plan(fx.root)
    assert plan.assign[CS_ONE] == plan.assign[CS_TWO] == "cs329z"  # the CS329Z-like folder: one project with 2 chats
    projects = {w.id: w for w in plan.workspaces if w.project}
    assert set(projects) == {"cs329z", "llama-ui-lab"}
    assert projects["cs329z"].chats == sorted([CS_ONE, CS_TWO]) and projects["llama-ui-lab"].chats == []
    assert plan.assign[PLAIN] == "c-55555555" and plan.assign[EMPTY] == "c-66666666"
    assert plan.assign[OLD_NAME].startswith("c-") and plan.assign[OWN_FOLDER].startswith("c-")  # their cwd pointed inside the data folder
    assert plan.assign[RUN_MINE] == "cs329z" and plan.assign[RUN_FREE] == "me" and plan.assign[RUN_LOST] == "me"
    assert set(plan.assign) == set(conversations(fx.root))
    assert sorted(plan.clear_cwd) == sorted([OLD_NAME, OWN_FOLDER])
    assert set(ORPHANS) <= {Path(p).name for p in plan.legacy}  # empty folders of chats that are gone: listed, never moved
    assert any(RUN_LOST in line for line in plan.notes)  # a run whose job is unknown is listed, not guessed


# ---- apply ------------------------------------------------------------------------------------------------

def test_apply_needs_the_plan_id_from_the_dry_run(fx: Fixture):
    plan = dry_run(fx.root)
    before = tree_hash(fx.root)
    for confirm in (None, "", "not-the-id"):
        with pytest.raises(Refused):
            apply(fx.root, confirm=confirm)
    assert tree_hash(fx.root) == before
    assert not (fx.root / "migrations" / "workspaces-v1" / "journal.jsonl").exists()
    apply(fx.root, confirm=plan.plan_id)
    assert (fx.root / "migrations" / "workspaces-v1" / "journal.jsonl").is_file()


def test_apply_refuses_when_the_data_changed_since_the_dry_run(fx: Fixture):
    plan = dry_run(fx.root)
    (fx.root / "chats" / CS_TWO).mkdir()
    (fx.root / "chats" / CS_TWO / "late.txt").write_text("new", encoding="utf-8")
    with pytest.raises(Refused, match="changed"):
        apply(fx.root, confirm=plan.plan_id)


def test_apply_refuses_while_a_store_runs(fx: Fixture):
    plan = dry_run(fx.root)
    held = acquire_lock(fx.root)
    try:
        with pytest.raises(Refused, match="running"):
            apply(fx.root, confirm=plan.plan_id)
    finally:
        held.release()


def test_apply_never_runs_on_the_real_data_folder_from_a_test(fx: Fixture, tmp_path: Path, monkeypatch: pytest.MonkeyPatch):
    home = tmp_path / "home"
    (home / ".margin").mkdir(parents=True)
    monkeypatch.setenv("HOME", str(home))
    with pytest.raises(Refused, match="real data folder"):
        apply(home / ".margin", confirm="x")


def test_apply_moves_every_file_with_the_same_bytes(fx: Fixture):
    before = {str(p.relative_to(fx.root)): sha(p) for p in fx.root.rglob("*") if p.is_file() and "migrations" not in p.parts and not p.name.startswith("chats.db")}
    convs_before = conversations(fx.root)
    result = run_apply(fx)
    assert result.ok and not result.conflicts
    assert result.verified_files >= 12 and result.missing == []  # every file hashed in the plan is at its new place with the same SHA-256
    cs, free = fx.root / "workspaces" / "cs329z", fx.root / "workspaces" / "c-55555555"
    moved = {
        f"chats/{CS_ONE}/rules.md": cs / "chats" / CS_ONE / "rules.md",
        f"chats/{CS_ONE}/work/answer.txt": cs / "chats" / CS_ONE / "work" / "answer.txt",
        f"chats/{CS_ONE}/jobs/{JOB_MINE}/runs/1700000000000.json": cs / "chats" / CS_ONE / "jobs" / JOB_MINE / "runs" / "1700000000000.json",
        f"notebooks/{PLAIN}/log.jsonl": free / "chats" / PLAIN / "notebook" / "log.jsonl",
        f"notebooks/{PLAIN}/pages/0001.md": free / "chats" / PLAIN / "notebook" / "pages" / "0001.md",
        f"episodes/{PLAIN}/outputs/Ab3dE.txt": free / "chats" / PLAIN / "episodes" / "outputs" / "Ab3dE.txt",
        f"notebooks/{CS_TWO}/log.jsonl": cs / "chats" / CS_TWO / "notebook" / "log.jsonl",
        f"chats/{OWN_FOLDER}/work/mine.txt": next((fx.root / "workspaces").glob(f"c-44444444*/chats/{OWN_FOLDER}/work/mine.txt")),
    }
    for old, new in moved.items():
        assert sha(new) == before[old], old
    # untouched: the person's own notes, the schedule, the settings
    assert sha(fx.root / "me" / "rules.md") == before["me/rules.md"] and sha(fx.root / "prefs.json") == before["prefs.json"]
    # every conversation has a workspace whose folder exists; the only other change is the cleared data-folder cwd
    after = conversations(fx.root)
    assert all((fx.root / "workspaces" / d["workspaceId"] / "workspace.json").is_file() or d["workspaceId"] == "me" for d in after.values())
    for conv, doc in after.items():
        old = {k: v for k, v in convs_before[conv].items() if not (k == "cwd" and conv in (OLD_NAME, OWN_FOLDER))}
        assert {k: v for k, v in doc.items() if k != "workspaceId"} == old, conv


def test_one_project_with_two_chats_and_its_folder_attached(fx: Fixture):
    run_apply(fx)
    cs = fx.root / "workspaces" / "cs329z"
    record = json.loads((cs / "workspace.json").read_text())
    assert record["id"] == "cs329z" and record["project"] is True and record["name"] == "CS329Z"
    folders = json.loads((cs / "folders.json").read_text())["folders"]
    assert [f["path"] for f in folders] == [str(fx.outside)] and folders[0]["label"] == "CS329Z"
    assert (cs / "WORKSPACE.md").is_file()
    docs = conversations(fx.root, normalize=False)
    assert docs[CS_ONE]["workspaceId"] == docs[CS_TWO]["workspaceId"] == "cs329z"
    assert docs[CS_ONE]["cwd"] == str(fx.outside)  # an outside folder stays the chat's working folder


def test_implicit_workspaces_hold_only_the_record_and_the_chat(fx: Fixture):
    run_apply(fx)
    folder = fx.root / "workspaces" / "c-55555555"
    record = json.loads((folder / "workspace.json").read_text())
    assert record["project"] is False
    assert sorted(p.name for p in folder.iterdir()) == ["WORKSPACE.md", "chats", "workspace.json"]
    assert conversations(fx.root)[TASK]["workspaceId"].startswith("c-")


def test_folder_notes_become_the_workspace_with_the_text_byte_equal(fx: Fixture):
    old_dir = next((fx.root / "workspaces").glob("llama-ui-lab-*"))
    old_bytes = (old_dir / "NOTES.md").read_bytes()
    run_apply(fx)
    ws = fx.root / "workspaces" / "llama-ui-lab"
    assert (ws / "notes.md").read_bytes() == old_bytes == NOTES_TEXT.encode()
    assert sorted(p.name for p in (ws / "history").iterdir()) == ["NOTES-20261201-100000-episode-01.md"]
    assert json.loads((ws / "workspace.json").read_text())["project"] is True
    assert [f["path"] for f in json.loads((ws / "folders.json").read_text())["folders"]] == [str(fx.notes_folder)]
    assert not old_dir.exists()  # renamed, not copied: one place per fact
    assert [p.name for p in ws.iterdir() if p.name.lower() == "notes.md"] == ["notes.md"]  # the name is lower case on a disk that ignores case too


def test_run_chats_follow_their_job(fx: Fixture):
    run_apply(fx)
    docs = conversations(fx.root)
    assert docs[RUN_MINE]["workspaceId"] == "cs329z" and docs[RUN_FREE]["workspaceId"] == "me" and docs[RUN_LOST]["workspaceId"] == "me"
    job = fx.root / "workspaces" / "cs329z" / "chats" / CS_ONE / "jobs" / JOB_MINE
    assert (job / "job.json").is_file()  # the job folder moved with its chat
    assert (job / "runs" / "1700000000000" / "rules.md").read_text() == "run rules\n"
    assert (job / "runs" / "1700000000000" / "notebook" / "log.jsonl").read_text() == '{"id": "r1"}\n'  # the run chat's own notebook is inside its job
    assert (fx.root / "me" / "jobs" / JOB_FREE / "job.json").is_file()  # a job with no chat stays where it is
    dirs = ChatDirs.at(fx.root)
    dirs.bind_workspaces(lambda conv: conversations(fx.root).get(conv, {}).get("workspaceId"))
    dirs.bind_jobs(lambda job_id: {JOB_MINE: CS_ONE}.get(job_id))
    assert dirs.chat(RUN_MINE) == job / "runs" / "1700000000000"


def test_data_folder_cwd_is_cleared_and_remembered(fx: Fixture):
    run_apply(fx)
    docs = conversations(fx.root)
    assert "cwd" not in docs[OLD_NAME] and "cwd" not in docs[OWN_FOLDER]
    journal = (fx.root / "migrations" / "workspaces-v1" / "journal.jsonl").read_text()
    assert str(fx.alias) in journal  # the old value is in the journal, so a rollback can put it back


def test_old_places_are_left_as_links_and_the_resolver_reads_the_new_ones(fx: Fixture):
    run_apply(fx)
    for old in (fx.root / "chats" / CS_ONE, fx.root / "notebooks" / PLAIN, fx.root / "episodes" / PLAIN):
        assert old.is_symlink() and not Path(__import__("os").readlink(old)).is_absolute() and old.resolve().is_dir()
    dirs = ChatDirs.at(fx.root)
    dirs.bind_workspaces(lambda conv: conversations(fx.root).get(conv, {}).get("workspaceId"))
    assert dirs.chat(CS_ONE) == fx.root / "workspaces" / "cs329z" / "chats" / CS_ONE
    assert dirs.notebook(PLAIN) == fx.root / "workspaces" / "c-55555555" / "chats" / PLAIN / "notebook"
    assert dirs.episodes(PLAIN) == fx.root / "workspaces" / "c-55555555" / "chats" / PLAIN / "episodes"
    assert set(dirs.chat_ids()) >= {CS_ONE, CS_TWO, PLAIN}


def test_nothing_the_plan_does_not_know_is_deleted(fx: Fixture):
    before = {str(p.relative_to(fx.root)) for p in fx.root.rglob("*") if "migrations" not in p.parts and not p.name.startswith("chats.db")}
    run_apply(fx)
    after = {str(p.relative_to(fx.root)) for p in fx.root.rglob("*")}
    for orphan in ORPHANS:
        assert f"chats/{orphan}" in after  # empty folders of deleted chats are listed for the later cleanup, never removed here
    assert "notebooks/sched-j-ca7c4a00-1699999999999/log.jsonl" in after  # a notebook with no conversation is left in place
    assert {p for p in before if p.startswith(("me/", "prefs", "memory", "schedule"))} <= after
    assert (fx.root / "cache" / "outputs" / "pool1.txt").read_text() == "pool\n" and (fx.root / "outputs").is_symlink()  # a cache moves to cache/, hash-checked, with a link


# ---- a target in the way ------------------------------------------------------------------------------------

def test_a_target_in_the_way_is_reported_and_never_overwritten(fx: Fixture):
    from chatstore.workspaces import Workspaces

    Workspaces(ChatDirs.at(fx.root)).create("c-55555555", "Chat", project=False)  # the chat already has its workspace, and a notebook is already in it
    db = sqlite3.connect(fx.root / "chats.db")
    db.execute("UPDATE docs SET data = json_set(data, '$.workspaceId', 'c-55555555') WHERE tbl='conversations' AND id=?", (PLAIN,))
    db.commit()
    db.close()
    blocker = fx.root / "workspaces" / "c-55555555" / "chats" / PLAIN / "notebook" / "keep.txt"
    blocker.parent.mkdir(parents=True)
    blocker.write_text("do not touch", encoding="utf-8")
    plan = dry_run(fx.root)
    assert any("notebook" in c and PLAIN in c for c in plan.conflicts)
    result = apply(fx.root, confirm=plan.plan_id)
    assert not result.ok and result.conflicts
    assert blocker.read_text() == "do not touch"
    assert (fx.root / "notebooks" / PLAIN / "log.jsonl").is_file() and not (fx.root / "notebooks" / PLAIN).is_symlink()  # the source stays where it was
    assert not (blocker.parent / "log.jsonl").exists()  # no merge
    report = (fx.root / "migrations" / "workspaces-v1" / "report.md").read_text()
    assert "keep.txt" not in report and PLAIN in report  # named by folder, with no file contents
    # everything else still moved
    assert (fx.root / "workspaces" / "cs329z" / "chats" / CS_ONE / "rules.md").is_file()


# ---- crash safety ---------------------------------------------------------------------------------------------

def test_a_crash_after_every_journal_line_then_a_rerun_ends_in_the_same_tree(fx: Fixture, tmp_path: Path):
    reference = tmp_path / "ref"
    ref = make_data(reference)
    plan = dry_run(ref.root)
    done = apply(ref.root, confirm=plan.plan_id)
    assert done.ok
    want_tree, want_convs, lines = tree_hash(ref.root), conversations(ref.root), done.journal_lines
    steps = len(plan.ops)
    assert lines >= 20 and steps >= 10
    for n in range(1, lines):
        for where in ("line", "action"):
            if where == "action" and n > steps:
                continue  # one crash point per step (after its action, before its done line)
            attempt = make_data(tmp_path / f"crash-{where}-{n}")
            plan = dry_run(attempt.root)
            with pytest.raises(SimulatedCrash):
                apply(attempt.root, confirm=plan.plan_id, **({"crash_after_line": n} if where == "line" else {"crash_after_action": n}))
            finished = apply(attempt.root)  # a rerun needs no id: it resumes the journal
            assert finished.ok, (where, n)
            assert tree_hash(attempt.root) == want_tree, (where, n)
            assert conversations(attempt.root) == want_convs, (where, n)
            shutil.rmtree(attempt.root.parent)


def test_a_second_apply_has_nothing_to_do(fx: Fixture):
    run_apply(fx)
    after = tree_hash(fx.root)
    plan = dry_run(fx.root)
    assert plan.ops == [] and plan.conflicts == []
    again = apply(fx.root, confirm=plan.plan_id)
    assert again.ok and tree_hash(fx.root) == after


# ---- rollback -----------------------------------------------------------------------------------------------------

def test_rollback_restores_the_tree_and_the_conversations(fx: Fixture):
    before, convs = tree_hash(fx.root), conversations(fx.root)
    run_apply(fx)
    assert tree_hash(fx.root) != before
    result = rollback(fx.root)
    assert result.ok and result.problems == []
    assert tree_hash(fx.root) == before
    assert conversations(fx.root) == convs  # workspaceId gone, the data-folder cwd values back
    assert next((fx.root / "migrations" / "workspaces-v1").glob("chats.db.before-*")).is_file()  # the backup is kept, never used wholesale


def test_rollback_keeps_a_chat_made_after_the_apply(fx: Fixture):
    from chatstore.db import Store

    run_apply(fx)
    store = Store(str(fx.root / "chats.db"))
    store.put("conversations", [{"id": "new-chat", "name": "after", "lastModified": 9, "workspaceId": "c-aaaa0000"}])
    store.close()
    rollback(fx.root)
    assert conversations(fx.root)["new-chat"]["workspaceId"] == "c-aaaa0000"


# ---- the command line -----------------------------------------------------------------------------------------------

def test_the_command_line_needs_a_data_folder_and_defaults_to_a_dry_run(fx: Fixture, capsys: pytest.CaptureFixture[str]):
    with pytest.raises(SystemExit):
        main([])  # no default folder: it can never be pointed at ~/.margin by accident
    before = tree_hash(fx.root)
    assert main(["--data-dir", str(fx.root)]) == 0
    out = capsys.readouterr().out
    assert "dry run" in out.lower() and "--confirm" in out
    assert tree_hash(fx.root) == before
    plan_id = build_plan(fx.root).plan_id
    assert main(["--data-dir", str(fx.root), "--apply"]) != 0  # no id
    assert main(["--data-dir", str(fx.root), "--apply", "--confirm", plan_id]) == 0
    assert main(["--data-dir", str(fx.root), "--rollback"]) == 0
    assert tree_hash(fx.root) == before


# ---- more edges ---------------------------------------------------------------------------------------------------------------------

def test_a_chat_that_already_has_a_workspace_is_moved_into_it(fx: Fixture):
    from chatstore.workspaces import Workspaces

    Workspaces(ChatDirs.at(fx.root)).create("c-55555555", "Chat", project=False)
    db = sqlite3.connect(fx.root / "chats.db")
    db.execute("UPDATE docs SET data = json_set(data, '$.workspaceId', 'c-55555555') WHERE tbl='conversations' AND id=?", (PLAIN,))
    db.commit()
    db.close()
    plan = dry_run(fx.root)
    assert plan.assign[PLAIN] == "c-55555555" and "c-55555555" not in {w.id for w in plan.workspaces}  # nothing is made twice
    apply(fx.root, confirm=plan.plan_id)
    assert (fx.root / "workspaces" / "c-55555555" / "chats" / PLAIN / "notebook" / "log.jsonl").is_file()


def test_saved_permissions_become_attached_folders_of_their_project(fx: Fixture):
    extra = fx.outside.parent / "datasets"
    extra.mkdir()
    (fx.root / "prefs.json").write_text(json.dumps({"Margin.folderAccess": json.dumps({str(fx.outside): [str(extra)]})}), encoding="utf-8")
    run_apply(fx)
    folders = json.loads((fx.root / "workspaces" / "cs329z" / "folders.json").read_text())["folders"]
    assert [(f["label"], f["access"]) for f in folders] == [("CS329Z", "always"), ("datasets", "always")]
    assert (fx.root / "prefs.json").read_text().count("folderAccess") == 1  # the setting itself is not touched (the cleanup is W7)


def test_old_folder_notes_that_match_no_folder_stay_and_are_listed(fx: Fixture):
    (fx.root / "workspace.json").write_text(json.dumps({"recent": []}), encoding="utf-8")  # nothing says which folder the notes are for
    plan = dry_run(fx.root)
    assert "llama-ui-lab" not in {w.id for w in plan.workspaces}
    assert any(p.startswith("workspaces/llama-ui-lab-") for p in plan.legacy)
    plan_with_folder = build_plan(fx.root, extra_folders=[fx.notes_folder])  # the person can name it
    assert "llama-ui-lab" in {w.id for w in plan_with_folder.workspaces}


def test_a_half_done_apply_blocks_a_new_dry_run_and_a_missing_plan_is_refused(fx: Fixture):
    plan = dry_run(fx.root)
    with pytest.raises(SimulatedCrash):
        apply(fx.root, confirm=plan.plan_id, crash_after_line=3)
    with pytest.raises(Refused, match="not finished"):
        dry_run(fx.root)  # it would replace the plan the half-done apply is following
    (fx.root / "migrations" / "workspaces-v1" / f"plan.{plan.plan_id}.json").unlink()
    with pytest.raises(Refused, match="plan"):
        apply(fx.root)


def test_a_crashed_rename_is_finished_from_the_disk_not_repeated(fx: Fixture):
    """Crash after the action and before its done line: the rerun sees the folder already at its new place."""
    plan = dry_run(fx.root)
    with pytest.raises(SimulatedCrash):
        apply(fx.root, confirm=plan.plan_id, crash_after_action=2)
    lines = [json.loads(line) for line in (fx.root / "migrations" / "workspaces-v1" / "journal.jsonl").read_text().splitlines()]
    last = lines[-1]
    assert last["t"] == "intent"  # begun, acted on, not recorded
    finished = apply(fx.root)
    assert finished.ok and finished.resumed
    done = [json.loads(line) for line in (fx.root / "migrations" / "workspaces-v1" / "journal.jsonl").read_text().splitlines()]
    assert [r["outcome"] for r in done if r.get("op") == last["op"] and r["t"] == "done"] == ["already"]


def test_a_file_that_changes_in_the_move_is_reported_not_trusted(fx: Fixture, monkeypatch: pytest.MonkeyPatch):
    """A positive control for the hash check: if bytes differ after the move, the result says so and is not ok."""
    from chatstore import workspaces_migrate as wm

    real = wm.do_rename

    def damaging(root: Path, op):
        outcome = real(root, op)
        target = root / op.dst / "rules.md"
        if op.dst.endswith(f"chats/{CS_ONE}") and target.is_file():
            target.write_text("changed in the move\n", encoding="utf-8")
        return outcome

    monkeypatch.setattr(wm, "do_rename", damaging)
    result = run_apply(fx)
    assert not result.ok and any(m.endswith(f"chats/{CS_ONE}/rules.md") for m in result.missing)
    assert result.verified_files >= 10  # the rest still checked clean


# ---- backup_database: leftover vs crash rerun -----------------------------------------------------------------

def test_fresh_apply_replaces_leftover_backup(fx: Fixture):
    """A leftover backup with no journal begin for the plan: a new apply moves it aside and writes a fresh backup under the usual name."""
    from chatstore.workspaces_migrate import backup_database, record_dir

    record = record_dir(fx.root)
    record.mkdir(parents=True, exist_ok=True)
    plan = dry_run(fx.root)
    # Simulate a leftover backup from a previous attempt (different content from current chats.db)
    leftover = record / f"chats.db.before-{plan.plan_id}"
    leftover.write_bytes(b"OLD BACKUP CONTENT")
    # No journal exists (fresh apply)
    assert not (record / "journal.jsonl").exists()
    # Call backup_database directly — it should move the leftover aside and write a fresh backup
    backup_database(fx.root, plan.plan_id)
    # The old backup is moved aside to .1
    moved_aside = record / f"chats.db.before-{plan.plan_id}.1"
    assert moved_aside.is_file()
    assert moved_aside.read_bytes() == b"OLD BACKUP CONTENT"  # exact old bytes preserved
    # The new backup is under the usual name with exact new bytes (a real SQLite backup)
    assert leftover.is_file()
    assert leftover.read_bytes() != b"OLD BACKUP CONTENT"  # not the old bytes
    # Verify it's a valid SQLite database (starts with SQLite format header)
    assert leftover.read_bytes()[:16] == b"SQLite format 3\x00"


def test_reapply_moves_old_backup_aside_and_rollback_restores(fx: Fixture):
    """Whole cycle: apply, rollback, change database, re-apply with same plan id → both backups exist, rollback restores from usual name."""
    from chatstore.db import Store
    from chatstore.workspaces_migrate import record_dir

    record = record_dir(fx.root)
    
    # First apply
    plan = dry_run(fx.root)
    apply(fx.root, confirm=plan.plan_id)
    
    # Rollback
    rollback(fx.root)
    
    # Change the database (add a new conversation)
    store = Store(str(fx.root / "chats.db"))
    store.put("conversations", [{"id": "new-conv", "name": "New", "lastModified": 9999}])
    store.close()
    
    # Re-apply with the same plan id
    apply(fx.root, confirm=plan.plan_id)
    
    # Both backups should exist
    usual_backup = record / f"chats.db.before-{plan.plan_id}"
    moved_backup = record / f"chats.db.before-{plan.plan_id}.1"
    
    assert usual_backup.is_file(), "usual-name backup should exist"
    assert moved_backup.is_file(), "moved-aside backup should exist"
    
    # The moved-aside backup should have the old bytes (from before the database change)
    # We can't check exact bytes easily, but we can verify they're different from the new backup
    assert usual_backup.read_bytes() != moved_backup.read_bytes(), "backups should have different content"
    
    # Both should be valid SQLite databases
    assert usual_backup.read_bytes()[:16] == b"SQLite format 3\x00"
    assert moved_backup.read_bytes()[:16] == b"SQLite format 3\x00"
    
    # Rollback should restore the database matching the usual-name backup
    before_rollback = conversations(fx.root)
    rollback(fx.root)
    after_rollback = conversations(fx.root)
    
    # The new conversation should be gone after rollback (restored to pre-apply state)
    assert "new-conv" not in after_rollback
    assert before_rollback != after_rollback


def test_second_reapply_moves_to_dot_two(fx: Fixture):
    """A second re-apply moves aside to .2, never overwrites .1."""
    from chatstore.db import Store
    from chatstore.workspaces_migrate import record_dir

    record = record_dir(fx.root)
    
    # First apply
    plan = dry_run(fx.root)
    apply(fx.root, confirm=plan.plan_id)
    
    # Rollback
    rollback(fx.root)
    
    # Change the database
    store = Store(str(fx.root / "chats.db"))
    store.put("conversations", [{"id": "conv-v2", "name": "V2", "lastModified": 8888}])
    store.close()
    
    # First re-apply
    apply(fx.root, confirm=plan.plan_id)
    
    usual_backup = record / f"chats.db.before-{plan.plan_id}"
    first_moved = record / f"chats.db.before-{plan.plan_id}.1"
    
    assert usual_backup.is_file()
    assert first_moved.is_file()
    first_moved_bytes = first_moved.read_bytes()
    
    # Rollback again
    rollback(fx.root)
    
    # Change the database again
    store = Store(str(fx.root / "chats.db"))
    store.put("conversations", [{"id": "conv-v3", "name": "V3", "lastModified": 7777}])
    store.close()
    
    # Second re-apply
    apply(fx.root, confirm=plan.plan_id)
    
    # Now we should have .1 and .2
    second_moved = record / f"chats.db.before-{plan.plan_id}.2"
    
    assert usual_backup.is_file()
    assert first_moved.is_file()
    assert second_moved.is_file()
    
    # The .1 backup should not have been overwritten
    assert first_moved.read_bytes() == first_moved_bytes
    
    # All three should be valid SQLite databases
    assert usual_backup.read_bytes()[:16] == b"SQLite format 3\x00"
    assert first_moved.read_bytes()[:16] == b"SQLite format 3\x00"
    assert second_moved.read_bytes()[:16] == b"SQLite format 3\x00"


def test_crash_rerun_keeps_original_backup(fx: Fixture):
    """Journal already has begin (crash rerun): the original backup is kept byte for byte."""
    from chatstore.workspaces_migrate import backup_database, record_dir

    record = record_dir(fx.root)
    record.mkdir(parents=True, exist_ok=True)
    plan = dry_run(fx.root)
    # Write a journal with a begin record (simulating a crash rerun)
    journal_path = record / "journal.jsonl"
    journal_path.write_text(json.dumps({"t": "begin", "plan": plan.plan_id, "ops": len(plan.ops)}) + "\n", encoding="utf-8")
    # Create the original backup
    original = record / f"chats.db.before-{plan.plan_id}"
    original.write_bytes(b"ORIGINAL BACKUP KEEP ME")
    # Call backup_database with resumed=True — it should keep the original
    backup_database(fx.root, plan.plan_id, resumed=True)
    assert original.read_bytes() == b"ORIGINAL BACKUP KEEP ME"


# ---- backup_database: re-apply moves old backup aside -----------------------------------------------------------------

def test_reapply_moves_old_backup_aside_and_rollback_restores(fx: Fixture):
    """Whole cycle: apply, rollback, change database, re-apply with same plan id → both backups exist, rollback restores from usual name."""
    from chatstore.db import Store
    from chatstore.workspaces_migrate import record_dir

    record = record_dir(fx.root)
    
    # First apply
    plan = dry_run(fx.root)
    apply(fx.root, confirm=plan.plan_id)
    
    # Rollback
    rollback(fx.root)
    
    # Change the database (add a new conversation)
    store = Store(str(fx.root / "chats.db"))
    store.put("conversations", [{"id": "new-conv", "name": "New", "lastModified": 9999}])
    store.close()
    
    # Re-apply with the same plan id
    apply(fx.root, confirm=plan.plan_id)
    
    # Both backups should exist
    usual_backup = record / f"chats.db.before-{plan.plan_id}"
    moved_backup = record / f"chats.db.before-{plan.plan_id}.1"
    
    assert usual_backup.is_file(), "usual-name backup should exist"
    assert moved_backup.is_file(), "moved-aside backup should exist"
    
    # The moved-aside backup should have the old bytes (from before the database change)
    # We can't check exact bytes easily, but we can verify they're different from the new backup
    assert usual_backup.read_bytes() != moved_backup.read_bytes(), "backups should have different content"
    
    # Both should be valid SQLite databases
    assert usual_backup.read_bytes()[:16] == b"SQLite format 3\x00"
    assert moved_backup.read_bytes()[:16] == b"SQLite format 3\x00"
    
    # Rollback should restore the database matching the usual-name backup
    before_rollback = conversations(fx.root)
    rollback(fx.root)
    after_rollback = conversations(fx.root)
    
    # The new conversation should be gone after rollback (restored to pre-apply state)
    assert "new-conv" not in after_rollback
    assert before_rollback != after_rollback


def test_second_reapply_moves_to_dot_two(fx: Fixture):
    """A second re-apply moves aside to .2, never overwrites .1."""
    from chatstore.db import Store
    from chatstore.workspaces_migrate import record_dir

    record = record_dir(fx.root)
    
    # First apply
    plan = dry_run(fx.root)
    apply(fx.root, confirm=plan.plan_id)
    
    # Rollback
    rollback(fx.root)
    
    # Change the database
    store = Store(str(fx.root / "chats.db"))
    store.put("conversations", [{"id": "conv-v2", "name": "V2", "lastModified": 8888}])
    store.close()
    
    # First re-apply
    apply(fx.root, confirm=plan.plan_id)
    
    usual_backup = record / f"chats.db.before-{plan.plan_id}"
    first_moved = record / f"chats.db.before-{plan.plan_id}.1"
    
    assert usual_backup.is_file()
    assert first_moved.is_file()
    first_moved_bytes = first_moved.read_bytes()
    
    # Rollback again
    rollback(fx.root)
    
    # Change the database again
    store = Store(str(fx.root / "chats.db"))
    store.put("conversations", [{"id": "conv-v3", "name": "V3", "lastModified": 7777}])
    store.close()
    
    # Second re-apply
    apply(fx.root, confirm=plan.plan_id)
    
    # Now we should have .1 and .2
    second_moved = record / f"chats.db.before-{plan.plan_id}.2"
    
    assert usual_backup.is_file()
    assert first_moved.is_file()
    assert second_moved.is_file()
    
    # The .1 backup should not have been overwritten
    assert first_moved.read_bytes() == first_moved_bytes
    
    # All three should be valid SQLite databases
    assert usual_backup.read_bytes()[:16] == b"SQLite format 3\x00"
    assert first_moved.read_bytes()[:16] == b"SQLite format 3\x00"
    assert second_moved.read_bytes()[:16] == b"SQLite format 3\x00"
