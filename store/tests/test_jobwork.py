"""A job's own work/ folder (C-258 slice 3, docs/plans/job-folder.md): files the job makes, versioned like a chat's work/.

Only the chat that made the job may write there (through its file tools), judged by where a path really leads.
"""

import os
from pathlib import Path

from chatstore import limits
from chatstore.folderguard import GuardRoots, check
from chatstore.jobguard import make_refuse
from chatstore.jobindex import MADE_BY_CODE
from chatstore.memory import CHAT_PARTS
from chatstore.version_hook import keep_before_write
from chatstore.versions import Versions
from test_jobfolders import CHAT, OTHER, rig


def _folder(sched, job: dict) -> Path:
    folders = sched.book.folders
    assert folders is not None
    return folders.where(job)


def _verdict(sched, dirs, tmp_path: Path, conv: str, path: Path, tool: str = "write_file") -> str:
    home = tmp_path / "home"
    home.mkdir(exist_ok=True)
    roots = GuardRoots(data_dir=dirs.root, allowed_private=dirs.allowed_for(conv), refuse=make_refuse(dirs, lambda job: sched.book.get(job)["parent"], conv))
    return str(check(tool, {"path": str(path)}, folder=dirs.chat(conv), home=home, roots=roots, granted=[])["verdict"])


def test_the_parent_chat_may_write_files_in_its_jobs_work_folder_at_any_depth(tmp_path: Path) -> None:
    sched, dirs, _ = rig(tmp_path)
    job = sched.create("Words", "teach", "every 2h", parent=CHAT)
    work = _folder(sched, job) / "work"
    for name in ("list.txt", "a/b/deep.md", ".hidden", "Ünï.txt"):
        assert _verdict(sched, dirs, tmp_path, CHAT, work / name) == "allow", name
        assert _verdict(sched, dirs, tmp_path, CHAT, work / name, "edit_file") == "allow", name


def test_nobody_else_writes_there(tmp_path: Path) -> None:
    sched, dirs, _ = rig(tmp_path)
    mine = sched.create("Words", "teach", "every 2h", parent=CHAT)
    theirs = sched.create("Other", "teach", "every 2h", parent=OTHER)
    chatless = sched.create("Mail", "mail", "every 3h")
    assert _verdict(sched, dirs, tmp_path, CHAT, _folder(sched, theirs) / "work" / "x.txt") == "blocked"
    assert _verdict(sched, dirs, tmp_path, CHAT, _folder(sched, chatless) / "work" / "x.txt") == "blocked"
    assert _verdict(sched, dirs, tmp_path, f"sched-{mine['id']}-1700000000000", _folder(sched, mine) / "work" / "x.txt") == "blocked"  # a run chat keeps to its own folder


def test_the_job_folder_must_exist_the_store_made_it_a_chat_never_creates_one(tmp_path: Path) -> None:
    sched, dirs, _ = rig(tmp_path)
    planted = dirs.chats / CHAT / "jobs" / "j-0badbeef"
    refuse = make_refuse(dirs, lambda _j: CHAT, CHAT)  # jobs.json says CHAT made it, but no folder was made by the store
    assert refuse(str(planted / "work" / "x.txt"), True, False) is True
    assert refuse(str(planted / "work" / "a" / "b.txt"), True, False) is True


def test_an_upper_case_work_folder_is_the_same_folder(tmp_path: Path) -> None:
    sched, dirs, _ = rig(tmp_path)
    job = sched.create("Words", "teach", "every 2h", parent=CHAT)
    assert make_refuse(dirs, lambda _j: CHAT, CHAT)(str(_folder(sched, job) / "WORK" / "x.txt"), True, False) is False  # folded like every other name here
    assert make_refuse(dirs, lambda _j: OTHER, CHAT)(str(_folder(sched, job) / "WORK" / "x.txt"), True, False) is True


def test_a_job_folder_planted_here_whose_parent_is_another_is_not_writable(tmp_path: Path) -> None:
    sched, dirs, _ = rig(tmp_path)
    job = sched.create("Words", "teach", "every 2h", parent=CHAT)
    path = str(_folder(sched, job) / "work" / "x.txt")
    assert make_refuse(dirs, lambda _j: CHAT, CHAT)(path, True, False) is False
    assert make_refuse(dirs, lambda _j: OTHER, CHAT)(path, True, False) is True
    assert make_refuse(dirs, lambda _j: None, CHAT)(path, True, False) is True


def test_the_job_files_next_to_work_stay_refused(tmp_path: Path) -> None:
    sched, dirs, _ = rig(tmp_path)
    job = sched.create("Words", "teach", "every 2h", parent=CHAT)
    folder = _folder(sched, job)
    for name in ("job.json", "JOB.md", "runs/1700000000000.json", "notebook/runs.jsonl", "workshop/x.txt", "work.txt", "work", "WORK2/x.txt"):
        assert _verdict(sched, dirs, tmp_path, CHAT, folder / name) == "blocked", name
    assert _verdict(sched, dirs, tmp_path, CHAT, folder / "work" / ".versions" / "x.txt" / "v0001") == "blocked"  # the store's history
    assert _verdict(sched, dirs, tmp_path, CHAT, folder / "work" / "a" / ".versions" / "x.txt") == "blocked"  # at any depth
    assert _verdict(sched, dirs, tmp_path, CHAT, folder / "work" / "a" / ".VERSIONS" / "x.txt") == "blocked"  # in any spelling


def test_a_link_in_work_that_leads_to_a_protected_place_is_refused_where_it_leads(tmp_path: Path) -> None:
    sched, dirs, _ = rig(tmp_path)
    job = sched.create("Words", "teach", "every 2h", parent=CHAT)
    folder = _folder(sched, job)
    (folder / "work").mkdir(exist_ok=True)
    dirs.me.mkdir(parents=True, exist_ok=True)
    (dirs.me / "notes.md").write_text("x", encoding="utf-8")
    targets = {"to_json": folder / "job.json", "to_index": folder / "JOB.md", "to_runs": folder / "runs", "to_me": dirs.me / "notes.md", "to_schedule": sched.book.home / "jobs.json"}
    for name, target in targets.items():
        (folder / "work" / name).symlink_to(target)
        path = folder / "work" / name
        want = "blocked" if target.is_relative_to(dirs.root) else None  # the schedule folder is outside the data folder's allowed list: asked about, never allowed
        got = _verdict(sched, dirs, tmp_path, CHAT, path)
        assert got == want if want else got != "allow", (name, got)
    (folder / "work" / "dir_to_runs").symlink_to(folder / "runs")
    assert _verdict(sched, dirs, tmp_path, CHAT, folder / "work" / "dir_to_runs" / "x.json") == "blocked"


def test_a_hard_linked_file_in_work_is_refused(tmp_path: Path) -> None:
    sched, dirs, _ = rig(tmp_path)
    job = sched.create("Words", "teach", "every 2h", parent=CHAT)
    folder = _folder(sched, job)
    (folder / "work").mkdir(exist_ok=True)
    os.link(folder / "job.json", folder / "work" / "copy.json")
    assert _verdict(sched, dirs, tmp_path, CHAT, folder / "work" / "copy.json") == "blocked"


def test_a_second_write_keeps_the_first_version(tmp_path: Path) -> None:
    sched, dirs, _ = rig(tmp_path)
    job = sched.create("Words", "teach", "every 2h", parent=CHAT)
    work = _folder(sched, job) / "work"
    work.mkdir(exist_ok=True)
    (work / "list.txt").write_text("first", encoding="utf-8")
    home = tmp_path / "home"
    home.mkdir(exist_ok=True)
    assert keep_before_write(dirs, "write_file", {"path": str(work / "list.txt")}, dirs.chat(CHAT), home) is None
    (work / "list.txt").write_text("second", encoding="utf-8")
    saved = Versions(work).listing("list.txt")
    assert len(saved) == 1 and Versions(work).read("list.txt", saved[0].number, 100)[0] == b"first"
    assert (work / ".versions").is_dir()


def test_a_write_that_cannot_be_kept_does_not_go_ahead(tmp_path: Path, monkeypatch) -> None:
    sched, dirs, _ = rig(tmp_path)
    job = sched.create("Words", "teach", "every 2h", parent=CHAT)
    work = _folder(sched, job) / "work"
    work.mkdir(exist_ok=True)
    (work / "big.txt").write_text("x" * 50, encoding="utf-8")
    monkeypatch.setattr(limits, "VERSION_MAX_BYTES", 10)
    home = tmp_path / "home"
    home.mkdir(exist_ok=True)
    refused = keep_before_write(dirs, "write_file", {"path": str(work / "big.txt")}, dirs.chat(CHAT), home)
    assert refused is not None and "big.txt" in refused[0]


def test_the_index_and_the_chat_index_name_work(tmp_path: Path) -> None:
    sched, dirs, _ = rig(tmp_path)
    job = sched.create("Words", "teach", "every 2h", parent=CHAT)
    text = (_folder(sched, job) / "JOB.md").read_text(encoding="utf-8")
    assert text.startswith(MADE_BY_CODE) and "work/" in text
    assert "work/" in CHAT_PARTS["jobs"]


def test_a_rebuild_keeps_the_work_files_and_their_versions(tmp_path: Path) -> None:
    sched, dirs, _ = rig(tmp_path)
    job = sched.create("Words", "teach", "every 2h", parent=CHAT)
    work = _folder(sched, job) / "work"
    (work / ".versions").mkdir(parents=True)
    (work / "list.txt").write_text("kept", encoding="utf-8")
    (sched.book.home / "jobs.json").unlink()
    assert [r["id"] for r in sched.rebuild()["restored"]] == [job["id"]]
    assert (work / "list.txt").read_text(encoding="utf-8") == "kept" and (work / ".versions").is_dir()


def test_a_work_folder_that_is_itself_a_link_to_a_protected_place_gives_no_way_in(tmp_path: Path) -> None:
    sched, dirs, _ = rig(tmp_path)
    job = sched.create("Words", "teach", "every 2h", parent=CHAT)
    folder = _folder(sched, job)
    (folder / "runs").mkdir(exist_ok=True)
    (folder / "work").symlink_to(folder / "runs")
    assert _verdict(sched, dirs, tmp_path, CHAT, folder / "work" / "1700000000000.json") == "blocked"
