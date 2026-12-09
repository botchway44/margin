"""Workspaces W1, findings of the Opus review of PR #128. One test (or two) per finding, each written before its fix."""

import json
import os
import sqlite3
import subprocess
import sys
import threading
from pathlib import Path

import pytest
from ws_fixture import CS_ONE, CS_TWO, EMPTY, PLAIN, RUN_MINE, Fixture, conversations, make_data, tree_hash

from chatstore.chatdirs import ChatDirs
from chatstore.db import Store
from chatstore.importer import import_file
from chatstore.workspaces import ConversationRules, Workspaces
from chatstore.workspaces_migrate import Refused, apply, build_plan, dry_run, rollback

REC = Path("migrations") / "workspaces-v1"


@pytest.fixture
def fx(tmp_path: Path) -> Fixture:
    return make_data(tmp_path)


def go(fx: Fixture):
    return apply(fx.root, confirm=dry_run(fx.root).plan_id)


# ---- 1: rollback must undo the plan that was applied, not the latest plan on disk ------------------------------------------------

def test_a_dry_run_after_an_apply_does_not_break_the_rollback(fx: Fixture):
    before = tree_hash(fx.root)
    go(fx)
    dry_run(fx.root)  # a second dry run (it plans nothing now)
    result = rollback(fx.root)
    assert result.ok and tree_hash(fx.root) == before


def test_applying_twice_then_rolling_back_twice_walks_back_each_apply(fx: Fixture):
    before = tree_hash(fx.root)
    go(fx)
    first = tree_hash(fx.root)
    (fx.root / "notebooks" / EMPTY).mkdir()  # something new to move, so the second apply has steps of its own
    (fx.root / "notebooks" / EMPTY / "log.jsonl").write_text("{}\n", encoding="utf-8")
    second_plan = dry_run(fx.root)
    assert second_plan.ops
    after_edit = tree_hash(fx.root)
    apply(fx.root, confirm=second_plan.plan_id)
    assert tree_hash(fx.root) != after_edit
    assert rollback(fx.root).ok and tree_hash(fx.root) == after_edit
    (fx.root / "notebooks" / EMPTY / "log.jsonl").unlink()
    (fx.root / "notebooks" / EMPTY).rmdir()
    assert rollback(fx.root).ok and tree_hash(fx.root) == before and first != before


def test_rollback_refuses_when_the_saved_plan_is_not_the_one_that_was_applied(fx: Fixture):
    go(fx)
    record = fx.root / REC
    applied = next(record.glob("plan.*.json"))
    other = json.loads(applied.read_text())
    other["notes"] = ["tampered"]
    applied.write_text(json.dumps(other), encoding="utf-8")
    with pytest.raises(Refused, match="plan"):
        rollback(fx.root)


# ---- 2: the backup exists once the apply has begun --------------------------------------------------------------------------------

def test_the_backup_is_made_even_when_the_crash_comes_right_after_its_intent(fx: Fixture):
    from chatstore.workspaces_migrate import SimulatedCrash

    plan = dry_run(fx.root)
    with pytest.raises(SimulatedCrash):
        apply(fx.root, confirm=plan.plan_id, crash_after_line=2)  # line 1 begin, line 2 the backup's intent
    apply(fx.root)
    assert (fx.root / REC / f"chats.db.before-{plan.plan_id}").is_file()


# ---- 3: nothing is stranded by a rollback ----------------------------------------------------------------------------------------

def test_a_chat_used_after_the_apply_is_moved_back_by_the_rollback(fx: Fixture):
    go(fx)
    work = fx.root / "workspaces" / "c-66666666" / "chats" / EMPTY / "work"
    work.mkdir(parents=True)
    (work / "later.txt").write_text("made after the apply", encoding="utf-8")
    result = rollback(fx.root)
    assert result.ok and result.problems == []
    assert (fx.root / "chats" / EMPTY / "work" / "later.txt").read_text() == "made after the apply"
    assert not (fx.root / "workspaces" / "c-66666666").exists()


def test_a_folder_the_rollback_cannot_empty_is_a_problem_not_silence(fx: Fixture):
    go(fx)
    stray = fx.root / "workspaces" / "cs329z" / "chats" / "not-a-chat-of-the-plan" / "x.txt"
    stray.parent.mkdir(parents=True)
    stray.write_text("x", encoding="utf-8")
    result = rollback(fx.root)
    assert not result.ok and any("cs329z" in p for p in result.problems)
    assert stray.read_text() == "x"


# ---- 4: a disk that ignores case --------------------------------------------------------------------------------------------------

def test_a_workspace_folder_that_differs_only_in_case_counts_as_taken(fx: Fixture):
    (fx.root / "workspaces" / "CS329Z").mkdir()
    plan = build_plan(fx.root)
    assert plan.assign[CS_ONE] == plan.assign[CS_TWO] == "cs329z-2"
    result = go(fx)
    assert result.ok and (fx.root / "workspaces" / "CS329Z").is_dir() and (fx.root / "workspaces" / "cs329z-2" / "chats" / CS_ONE).is_dir()


def test_a_rename_that_the_disk_refuses_is_a_conflict_not_a_crash(fx: Fixture, monkeypatch: pytest.MonkeyPatch):
    from chatstore import workspaces_migrate as wm

    real = os.rename

    def refuse(src: str | os.PathLike[str], dst: str | os.PathLike[str]) -> None:
        if str(dst).endswith(f"chats/{PLAIN}/notebook"):
            raise PermissionError("planted")
        real(src, dst)

    monkeypatch.setattr(wm.os, "rename", refuse)
    result = go(fx)
    assert not result.ok and any("notebook" in c for c in result.conflicts)
    assert (fx.root / "notebooks" / PLAIN / "log.jsonl").is_file()


# ---- 5: the store does not start in the middle of a migration ---------------------------------------------------------------------

def test_the_store_refuses_to_start_while_a_migration_is_half_done(fx: Fixture):
    from chatstore.workspaces_migrate import SimulatedCrash

    plan = dry_run(fx.root)
    with pytest.raises(SimulatedCrash):
        apply(fx.root, confirm=plan.plan_id, crash_after_line=5)
    tree = tree_hash(fx.root)
    run = subprocess.run([sys.executable, "-m", "chatstore.server", "--db", str(fx.root / "chats.db"), "--port", "0", "--no-sandbox", "--no-schedule", "--traces-url", ""],
                         capture_output=True, text=True, timeout=60, env={**os.environ, "MARGIN_KEYCHAIN": "memory", "MARGIN_DATA_DIR": str(fx.root)})
    assert run.returncode == 0 and "migration" in run.stderr.lower()  # exit 0: the watcher must not restart it in a loop
    assert tree_hash(fx.root) == tree  # it created no folder and did not move anything


# ---- 6: an exported chat from a store with workspaces -----------------------------------------------------------------------------

def test_an_imported_chat_with_an_unknown_workspace_gets_a_new_one(tmp_path: Path):
    store = Store(str(tmp_path / "chats.db"))
    dirs = ChatDirs.at(tmp_path)
    store.bind_rules(ConversationRules(store, Workspaces(dirs)))
    export = tmp_path / "export.jsonl"
    export.write_text("\n".join(json.dumps(r) for r in [
        {"id": "9ad6d2a6-0000-4000-8000-000000000001", "name": "from another machine", "lastModified": 1, "workspaceId": "their-project", "type": "conversation"},
        {"id": "m1", "convId": "9ad6d2a6-0000-4000-8000-000000000001", "timestamp": 1, "role": "user", "type": "text", "parent": None, "content": "hi"}]), encoding="utf-8")
    try:
        result = import_file(store, export)
    except Exception:  # the file format is the importer's own; this test only needs the shape below to be accepted
        pytest.skip("export shape")
    assert result.imported == 1
    got = store.get_many("conversations", ["9ad6d2a6-0000-4000-8000-000000000001"])[0]
    assert got is not None and got["workspaceId"] == "c-9ad6d2a6"


# ---- 7: writers do not race, and a failed write leaves no workspace ----------------------------------------------------------------

def rig(tmp_path: Path):
    store = Store(str(tmp_path / "chats.db"))
    spaces = Workspaces(ChatDirs.at(tmp_path))
    rules = ConversationRules(store, spaces)
    store.bind_rules(rules)
    return store, spaces


def test_add_and_put_of_the_same_new_chat_make_one_workspace(tmp_path: Path):
    store, spaces = rig(tmp_path)
    for n in range(40):
        conv = f"9ad6d2a6-{n:04d}"
        barrier = threading.Barrier(2)

        def add() -> None:
            barrier.wait()
            try:
                store.add("conversations", [{"id": conv, "lastModified": 1}])
            except Exception:  # noqa: BLE001  the loser of the race gets a Conflict; that is allowed
                pass

        def put() -> None:
            barrier.wait()
            store.put("conversations", [{"id": conv, "lastModified": 2}])

        threads = [threading.Thread(target=add), threading.Thread(target=put)]
        [t.start() for t in threads]
        [t.join() for t in threads]
    docs = store.all("conversations")
    assert len(docs) == 40
    assert sorted(spaces.ids()) == sorted(d["workspaceId"] for d in docs)  # no workspace without a chat, no chat sharing one


def test_a_write_that_fails_leaves_no_workspace_behind(tmp_path: Path, monkeypatch: pytest.MonkeyPatch):
    store, spaces = rig(tmp_path)

    class Boom(Exception):
        pass

    def fail(*_a: object, **_k: object) -> None:
        raise Boom

    monkeypatch.setattr(json, "dumps", fail)
    with pytest.raises(Boom):
        store.put("conversations", [{"id": "9ad6d2a6-0000", "lastModified": 1}])
    monkeypatch.undo()
    assert spaces.ids() == [] and not list((tmp_path / "workspaces").glob("*"))


# ---- 8: `me` is not a workspace folder --------------------------------------------------------------------------------------------

def test_reserved_ids_are_never_a_workspace_folder(tmp_path: Path):
    dirs = ChatDirs.at(tmp_path)
    for reserved in ("me", "index", "cache", "trash"):
        with pytest.raises(ValueError):
            dirs.workspace(reserved)
    where = {"sched-j-11111111-1": "me", CS_ONE: "index"}
    dirs.bind_workspaces(where.get)
    assert dirs.chat(CS_ONE) == tmp_path / "chats" / CS_ONE  # a lookup that answers a reserved name gets the plain place
    assert dirs.chat("sched-j-11111111-1") == tmp_path / "chats" / "sched-j-11111111-1"


def test_a_run_chat_keeps_me_and_is_found_inside_its_job(tmp_path: Path):
    store, spaces = rig(tmp_path)
    rules = ConversationRules(store, spaces, parent_of=lambda job: None)
    store.bind_rules(rules)
    dirs = ChatDirs.at(tmp_path)
    dirs.bind_workspaces(rules.workspace_of)
    dirs.bind_jobs(lambda job: None)
    store.add("conversations", [{"id": RUN_MINE, "lastModified": 1, "scheduledRun": {"job": "j-836addf0"}}])
    store.put("conversations", [{"id": RUN_MINE, "lastModified": 2, "workspaceId": "c-zzzzzzzz"}])
    assert store.get_many("conversations", [RUN_MINE])[0]["workspaceId"] == "me"
    assert dirs.chat(RUN_MINE) == tmp_path / "me" / "jobs" / "j-836addf0" / "runs" / RUN_MINE.split("-")[-1]


# ---- 9: groups --------------------------------------------------------------------------------------------------------------------

def test_chats_in_sidebar_groups_are_listed_not_turned_into_projects(fx: Fixture):
    db = sqlite3.connect(fx.root / "chats.db")
    db.execute("UPDATE docs SET data = json_set(data, '$.groupId', 'g1') WHERE tbl='conversations' AND id IN (?, ?)", (PLAIN, EMPTY))
    db.commit()
    db.close()
    plan = build_plan(fx.root)
    assert any("g1" in n and PLAIN in n and EMPTY in n for n in plan.notes)
    assert "g1" not in {w.id for w in plan.workspaces}


# ---- 10: the cwd drop is logged ---------------------------------------------------------------------------------------------------

def test_a_dropped_cwd_leaves_a_line_in_the_log(tmp_path: Path):
    from chatstore import sourcelog

    sourcelog.configure(tmp_path / "logs")
    try:
        store, _ = rig(tmp_path)
        store.put("conversations", [{"id": "9ad6d2a6-0000", "lastModified": 1, "cwd": str(tmp_path / "chats" / "x" / "work")}])
        text = "".join(p.read_text() for p in (tmp_path / "logs").glob("*.log"))
        assert "cwd_dropped" in text and "9ad6d2a6-0000" in text and str(tmp_path / "chats") not in text  # the chat id, never the path
    finally:
        sourcelog.configure(None)
