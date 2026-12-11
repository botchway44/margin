"""C-265 (C): the fenced shell cannot read a job's signed state (`job.json`, and the run records and notebook under `me/jobs/`) although
`me/` and the chat folder are readable; the job's other files (notes, JOB.md, rules) stay readable. Real profile under sandbox-exec, fake world only."""

from __future__ import annotations

import os
from pathlib import Path

import pytest
from fence_world import World, build_world, command_env

from chatstore.fence_profile import profile_for
from chatstore.fence_run import SANDBOX_EXEC, run_fenced
from chatstore.fence_scope import FenceScope, fence_scope

needs_fence = pytest.mark.skipif(not os.access(SANDBOX_EXEC, os.X_OK), reason="no sandbox-exec on this machine")


@pytest.fixture
def world(tmp_path: Path) -> World:
    w = build_world(tmp_path)
    own = w.chat_a / "jobs" / "k"
    for path, text in {
        w.data / "me" / "jobs" / "j" / "notes.md": "me job notes",
        w.data / "me" / "jobs" / "j" / "JOB.md": "me job index",
        w.data / "me" / "jobs" / "j" / "runs" / "r1" / "record.json": "run record",
        w.data / "me" / "jobs" / "j" / "notebook" / "n.md": "job notebook",
        w.data / "me" / "notes.md": "my notes",
        own / "job.json": '{"signed": true}',
        own / "notes.md": "own job notes",
        own / "JOB.md": "own job index",
    }.items():
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text(text)
    return w


def scope(w: World) -> FenceScope:
    return fence_scope(data_dir=w.data, home=w.home, chat_dir=w.chat_a, opened=None, always=[], once=[], readable_private=[w.data / "me", w.chat_a], code_dirs=[w.repo])


def fenced(w: World, command: str) -> tuple[int | None, str]:
    done = run_fenced(command, scope(w), timeout=20, env=command_env(w))
    return done.exit_code, done.output


@needs_fence
def test_positive_control_unfenced_cat_of_the_same_files_works(world: World) -> None:
    assert (world.data / "me" / "jobs" / "j" / "job.json").read_text() == "{}"
    assert (world.chat_a / "jobs" / "k" / "job.json").read_text() == '{"signed": true}'


@needs_fence
def test_the_fence_still_reads_the_jobs_other_files_and_me(world: World) -> None:
    for rel, text in (("me/jobs/j/notes.md", "me job notes"), ("me/jobs/j/JOB.md", "me job index"), ("me/notes.md", "my notes")):
        code, out = fenced(world, f"cat {world.data}/{rel}")
        assert code == 0 and text in out, rel
    code, out = fenced(world, f"cat {world.chat_a}/jobs/k/notes.md {world.chat_a}/jobs/k/JOB.md")
    assert code == 0 and "own job notes" in out and "own job index" in out


@needs_fence
@pytest.mark.parametrize(("where", "rel", "text"), [
    ("data", "me/jobs/j/job.json", "{}"),
    ("chat", "jobs/k/job.json", '{"signed": true}'),
    ("data", "me/jobs/j/runs/r1/record.json", "run record"),
    ("data", "me/jobs/j/notebook/n.md", "job notebook"),
])
def test_the_fence_refuses_a_job_json_and_the_run_records(world: World, where: str, rel: str, text: str) -> None:
    base = world.data if where == "data" else world.chat_a
    code, out = fenced(world, f"cat {base}/{rel}")
    assert code != 0 and text not in out and "Operation not permitted" in out


@needs_fence
def test_other_spellings_of_the_name_are_refused_too(world: World) -> None:
    for command in (
        f"cat {world.data}/me/jobs/j/JOB.JSON",  # a disk that ignores case: the same file
        f"cat {world.home}/.llama-ui-lab/me/jobs/j/job.json",  # the data folder's other name
        f"cat {world.data}/me/jobs/j/../j/job.json",
        f"cd {world.data}/me/jobs/j && cat job.json",
    ):
        code, out = fenced(world, command)
        assert code != 0 and "{}" not in out, command


def test_the_profile_text_has_the_deny_after_the_allows_so_it_is_the_last_match(world: World) -> None:
    text = profile_for(scope(world), world.scratch)
    lines = text.splitlines()
    deny = [i for i, ln in enumerate(lines) if "regex" in ln and ln.startswith("(deny file-read*")]
    own = f'(allow file-read* (subpath "{scope(world).own_chat}"))'
    allow = [i for i, ln in enumerate(lines) if ln.startswith("(allow file-read* (subpath") and ln != own]
    assert deny and allow and min(deny) > max(allow)  # every folder allow comes before the first job-state deny (the chat folder's own allow is also listed readable; it is repeated below)
    last = max(i for i, ln in enumerate(lines) if ln == own)
    assert last > min(deny)  # the chat's own folder comes back after the job-state denies...
    assert lines[last + 1].startswith("(deny file-read*") and "regex" in lines[last + 1]  # ...and job.json is refused in it again


# --- a job run's OWN chat folder is me/jobs/<job>/runs/<run>/ (chatdirs.py chat()): it must stay readable to that chat, signed state never ---

@pytest.fixture
def run_world(world: World) -> World:
    mine, other = world.data / "me" / "jobs" / "j" / "runs" / "r1", world.data / "me" / "jobs" / "j" / "runs" / "r2"
    for path, text in {
        mine / "rules.md": "my run rules", mine / "notes.md": "my run notes", mine / "job.json": "signed in my run folder",
        mine / "work" / "x.txt": "my work file", other / "rules.md": "OTHER chat's rules", other / "work" / "y.txt": "other work",
    }.items():
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text(text)
    return world


def run_scope(w: World) -> FenceScope:
    return fence_scope(data_dir=w.data, home=w.home, chat_dir=w.data / "me" / "jobs" / "j" / "runs" / "r1", opened=None, always=[], once=[],
                       readable_private=[w.data / "me", w.data / "me" / "jobs" / "j" / "runs" / "r1"], code_dirs=[w.repo])


def fenced_run(w: World, command: str) -> tuple[int | None, str]:
    done = run_fenced(command, run_scope(w), timeout=20, env=command_env(w))
    return done.exit_code, done.output


@needs_fence
def test_a_job_runs_own_chat_folder_can_list_and_read_its_files(run_world: World) -> None:
    mine = run_world.data / "me" / "jobs" / "j" / "runs" / "r1"
    code, out = fenced_run(run_world, f"pwd; ls {mine}; cat {mine}/rules.md {mine}/notes.md {mine}/work/x.txt")
    assert code == 0 and "my run rules" in out and "my run notes" in out and "my work file" in out and "rules.md" in out and "Operation not permitted" not in out


@needs_fence
def test_signed_state_stays_refused_even_inside_the_runs_own_folder_and_other_runs_stay_refused(run_world: World) -> None:
    base = run_world.data / "me" / "jobs" / "j"
    for command, secret in (
        (f"cat {base}/runs/r1/job.json", "signed in my run folder"),
        (f"cat {base}/job.json", "{}"),
        (f"cat {base}/runs/r2/rules.md", "OTHER chat's rules"),
        (f"cat {base}/runs/r2/work/y.txt", "other work"),
        (f"ls {base}/runs/r2", "rules.md"),
    ):
        code, out = fenced_run(run_world, command)
        assert code != 0 and secret not in out and "Operation not permitted" in out, command


@needs_fence
def test_a_run_folder_that_is_a_link_to_its_job_folder_makes_nothing_readable(run_world: World) -> None:
    """Defence in depth: `own_chat` never follows a link below the data folder (like `_canonical_chat`), so a run folder linked to its job folder
    does not turn the job's notebook and the other runs readable."""
    job = run_world.data / "me" / "jobs" / "j"
    link = job / "runs" / "r3"
    link.symlink_to(job)
    scope3 = fence_scope(data_dir=run_world.data, home=run_world.home, chat_dir=link, opened=None, always=[], once=[],
                         readable_private=[run_world.data / "me"], code_dirs=[run_world.repo])
    assert scope3.own_chat is None
    for rel, secret in (("notebook/n.md", "job notebook"), ("runs/r2/rules.md", "OTHER chat's rules")):
        done = run_fenced(f"cat {job}/{rel}", scope3, timeout=20, env=command_env(run_world))
        assert done.exit_code != 0 and secret not in done.output
