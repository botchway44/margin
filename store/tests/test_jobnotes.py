"""A job's own notes.md (C-258 slice 2, docs/plans/job-folder.md): the parent chat's model may write it, a run reads it as data, nothing else opens.

A job folder is a place a model can reach, so every read and write here is judged by where it really leads.
"""

import os
from pathlib import Path

from chatstore.connectors.memory import Memory
from chatstore.jobfolders import MAX_NOTE_CHARS, JobFolders
from chatstore.jobguard import make_refuse
from chatstore.jobindex import MADE_BY_CODE
from test_jobfolders import CHAT, OTHER, rig


def _folder(dirs, job: dict) -> Path:
    return JobFolders(dirs).where(job)


def _refuse(sched, dirs, conv: str = CHAT):
    return make_refuse(dirs, lambda job: sched.book.get(job)["parent"], conv)


# ---- the guard ------------------------------------------------------------------------------------------

def test_the_parent_chat_may_write_notes_md_of_its_own_job_and_nothing_else_new(tmp_path: Path) -> None:
    sched, dirs, _ = rig(tmp_path)
    mine = sched.create("Words", "teach", "every 2h", parent=CHAT)
    refuse = _refuse(sched, dirs)
    folder = _folder(dirs, mine)
    assert refuse(str(folder / "notes.md"), True, False) is False
    assert refuse(str(folder / "rules.md"), True, False) is False and refuse(str(folder / "progress.md"), True, False) is False
    for name in ("job.json", "JOB.md", "notebook/runs.jsonl", "runs/1700000000000.json", "other.md", "notes.md.tmp"):
        assert refuse(str(folder / name), True, False) is True, name


def test_no_other_chat_and_no_chatless_job_opens_to_a_write(tmp_path: Path) -> None:
    sched, dirs, _ = rig(tmp_path)
    theirs = sched.create("Other", "teach", "every 2h", parent=OTHER)
    chatless = sched.create("Mail", "mail", "every 3h")
    refuse = _refuse(sched, dirs)
    assert refuse(str(_folder(dirs, theirs) / "notes.md"), True, False) is True
    assert refuse(str(_folder(dirs, chatless) / "notes.md"), True, False) is True
    assert refuse(str(dirs.me / "notes.md"), True, False) is True  # me/notes.md stays the store's (the person's notes)


def test_a_run_chat_cannot_write_its_jobs_notes_md(tmp_path: Path) -> None:
    sched, dirs, _ = rig(tmp_path)
    job = sched.create("Words", "teach", "every 2h", parent=CHAT)
    refuse = make_refuse(dirs, lambda j: sched.book.get(j)["parent"], f"sched-{job['id']}-1700000000000")
    assert refuse(str(_folder(dirs, job) / "notes.md"), True, False) is True


def test_a_notes_md_that_is_a_link_to_a_protected_file_is_refused_where_it_leads(tmp_path: Path) -> None:
    sched, dirs, _ = rig(tmp_path)
    job = sched.create("Words", "teach", "every 2h", parent=CHAT)
    folder = _folder(dirs, job)
    (folder / "notes.md").symlink_to(folder / "job.json")
    assert _refuse(sched, dirs)(os.path.realpath(folder / "notes.md"), True, False) is True


# ---- what a run reads -------------------------------------------------------------------------------------

def test_the_run_prompt_holds_the_notes_as_data(tmp_path: Path) -> None:
    sched, dirs, _ = rig(tmp_path)
    job = sched.create("Words", "teach", "every 2h", parent=CHAT)
    (_folder(dirs, job) / "notes.md").write_text("Seen already: apple, pear. NOTES-OF-THE-JOB-7741", encoding="utf-8")
    block = sched.book.folders.prompt_block(sched.book.get(job["id"]))
    assert "NOTES-OF-THE-JOB-7741" in block and "job/notes.md" in block


def test_the_notes_are_cut_at_the_same_limit_as_the_other_notes(tmp_path: Path) -> None:
    sched, dirs, _ = rig(tmp_path)
    job = sched.create("Words", "teach", "every 2h", parent=CHAT)
    (_folder(dirs, job) / "notes.md").write_text("x" * (MAX_NOTE_CHARS + 500) + "TAIL-9931", encoding="utf-8")
    block = sched.book.folders.prompt_block(sched.book.get(job["id"]))
    assert "TAIL-9931" not in block and f"cut off at {MAX_NOTE_CHARS} characters" in block


def test_a_linked_hard_linked_damaged_or_folder_notes_md_reads_as_nothing(tmp_path: Path) -> None:
    sched, dirs, _ = rig(tmp_path)
    job = sched.create("Words", "teach", "every 2h", parent=CHAT)
    folder = _folder(dirs, job)
    notes = folder / "notes.md"
    secret = dirs.root / "secret.txt"
    secret.write_text("SECRET-IN-THE-DATA-FOLDER-5512", encoding="utf-8")
    book = sched.book
    notes.symlink_to(secret)
    assert "SECRET-IN-THE-DATA-FOLDER-5512" not in book.folders.prompt_block(book.get(job["id"]))
    notes.unlink()
    os.link(secret, notes)
    assert "SECRET-IN-THE-DATA-FOLDER-5512" not in book.folders.prompt_block(book.get(job["id"]))
    notes.unlink()
    notes.write_bytes(b"fine start \xff\xfe\x00 damaged DAMAGED-6613")
    assert "DAMAGED-6613" not in book.folders.prompt_block(book.get(job["id"]))
    notes.unlink()
    notes.mkdir()
    assert "notes.md" not in book.folders.prompt_block(book.get(job["id"]))


def test_a_notes_md_outside_the_data_folder_by_link_is_skipped(tmp_path: Path) -> None:
    sched, dirs, _ = rig(tmp_path)
    job = sched.create("Words", "teach", "every 2h", parent=CHAT)
    outside = tmp_path / "outside.txt"
    outside.write_text("OUTSIDE-8841", encoding="utf-8")
    (_folder(dirs, job) / "notes.md").symlink_to(outside)
    assert "OUTSIDE-8841" not in sched.book.folders.prompt_block(sched.book.get(job["id"]))


# ---- what a run writes -----------------------------------------------------------------------------------

def test_update_notes_never_writes_through_a_planted_link(tmp_path: Path) -> None:
    sched, dirs, _ = rig(tmp_path)
    job = sched.create("Words", "teach", "every 2h", parent=CHAT)
    folder = _folder(dirs, job)
    victim = tmp_path / "victim.txt"
    victim.write_text("precious", encoding="utf-8")
    (folder / "notes.tmp").symlink_to(victim)
    (folder / "notes.md.tmp").symlink_to(victim)
    text, ok = Memory().run_tool("update_notes", {"text": "my notes"}, {}, {"home": str(sched.book.home), "job": job["id"], "jobDir": str(folder)})
    assert ok is True and (folder / "notes.md").read_text(encoding="utf-8") == "my notes"
    assert victim.read_text(encoding="utf-8") == "precious"


# ---- index and rebuild ----------------------------------------------------------------------------------

def test_job_md_names_notes_md(tmp_path: Path) -> None:
    sched, dirs, _ = rig(tmp_path)
    job = sched.create("Words", "teach", "every 2h", parent=CHAT)
    text = (_folder(dirs, job) / "JOB.md").read_text(encoding="utf-8")
    assert text.startswith(MADE_BY_CODE) and "notes.md" in text


def test_a_rebuild_keeps_the_notes_and_the_next_run_reads_them(tmp_path: Path) -> None:
    sched, dirs, _ = rig(tmp_path)
    job = sched.create("Words", "teach", "every 2h", parent=CHAT)
    (_folder(dirs, job) / "notes.md").write_text("REMEMBERED-4410", encoding="utf-8")
    (sched.book.home / "jobs.json").unlink()
    assert [r["id"] for r in sched.rebuild()["restored"]] == [job["id"]]
    assert "REMEMBERED-4410" in sched.book.folders.prompt_block(sched.book.get(job["id"]))
