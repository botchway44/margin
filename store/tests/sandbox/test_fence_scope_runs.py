"""C-279: a job run opened as a chat works in its own folder (`me/jobs/<job>/runs/<run>/`, or `<chat folder>/jobs/<job>/runs/<run>/`), so its `work/` is
writable in the fence. Any other depth, and any link below the data folder, is still refused."""

from __future__ import annotations

import os
from pathlib import Path

import pytest
from fence_world import World, build_world

from chatstore.fence_scope import FenceScope, fence_scope


@pytest.fixture
def world(tmp_path: Path) -> World:
    return build_world(tmp_path)


def scope(world: World, chat_dir: Path) -> FenceScope:
    return fence_scope(data_dir=world.data, home=world.home, chat_dir=chat_dir, opened=None, always=[], once=[], readable_private=[], code_dirs=[])


def real(path: Path) -> Path:
    return Path(os.path.realpath(path))


def test_a_run_of_a_built_in_job_has_its_own_work_folder(world: World) -> None:
    run = world.data / "me" / "jobs" / "j1" / "runs" / "r1"
    (run / "work").mkdir(parents=True)
    assert scope(world, run).writable == (real(run / "work"),)


def test_a_run_of_a_job_a_chat_made_has_its_own_work_folder(world: World) -> None:
    run = world.data / "workspaces" / "w" / "chats" / "z9" / "jobs" / "j1" / "runs" / "r1"
    (run / "work").mkdir(parents=True)
    assert scope(world, run).writable == (real(run / "work"),)


@pytest.mark.parametrize(
    "rel",
    ["me/jobs/j1/runs", "me/jobs/j1/r1", "me/jobs/j1/runs/r1/extra", "me/runs/r1", "me/jobs/j1/notes/r1", "workspaces/w/chats/z9/jobs/j1/runs", "workspaces/w/chats/z9/jobs/j1/x/r1", "workspaces/w/chats/z9/jobs/j1/runs/r1/x", "workspaces/w/jobs/j1/runs/r1"],
)
def test_another_shape_gets_no_work_folder(world: World, rel: str) -> None:
    folder = world.data / rel
    (folder / "work").mkdir(parents=True)
    assert scope(world, folder).writable == ()


def test_a_link_in_the_run_folder_is_still_refused(world: World) -> None:
    other = world.data / "me" / "jobs" / "j2" / "runs" / "r9"
    (other / "work").mkdir(parents=True)
    runs = world.data / "me" / "jobs" / "j1" / "runs"
    runs.mkdir(parents=True)
    (runs / "r1").symlink_to(other)
    assert scope(world, runs / "r1").writable == ()


def test_a_work_link_to_another_run_is_still_refused(world: World) -> None:
    mine = world.data / "me" / "jobs" / "j1" / "runs" / "r1"
    other = world.data / "me" / "jobs" / "j2" / "runs" / "r9"
    (other / "work").mkdir(parents=True)
    mine.mkdir(parents=True)
    (mine / "work").symlink_to(other / "work")
    assert scope(world, mine).writable == ()


def test_the_standard_chat_is_unchanged(world: World) -> None:
    chat = world.data / "workspaces" / "w" / "chats" / "z9"
    (chat / "work").mkdir(parents=True)
    assert scope(world, chat).writable == (real(chat / "work"),)
