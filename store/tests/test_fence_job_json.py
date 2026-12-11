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
    allow = [i for i, ln in enumerate(lines) if ln.startswith("(allow file-read* (subpath")]
    assert deny and allow and min(deny) > max(allow)
