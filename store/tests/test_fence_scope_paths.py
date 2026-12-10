"""More unit tests for fence_scope.py (docs/plans/shell-fence.md S2): a parent of home, a FIFO, a data folder behind a link, a relative chat folder."""

from __future__ import annotations

import contextlib
import os
import threading
from pathlib import Path

import pytest
from fence_world import World, build_world

from chatstore.fence_scope import FenceScope, fence_scope, safe_writable


@pytest.fixture
def world(tmp_path: Path) -> World:
    return build_world(tmp_path)


def _scope_for_chat(world: World, chat_dir: Path) -> FenceScope:
    return fence_scope(data_dir=world.data, home=world.home, chat_dir=chat_dir, opened=None, always=[], once=[], readable_private=[], code_dirs=[])


def test_a_folder_that_contains_home_is_never_writable(world: World, tmp_path_factory: pytest.TempPathFactory) -> None:
    """The data folder may live on another drive, so `contains the data folder` does not cover a parent of home."""
    ext_data = tmp_path_factory.mktemp("ext") / "margin"
    ext_data.mkdir()
    assert not safe_writable(world.root, ext_data, world.home)
    assert not safe_writable(world.home.parent, ext_data, world.home)
    assert _scope_with_data(world, ext_data, always=[world.root]).writable == ()


def _scope_with_data(world: World, data: Path, always: list[Path]) -> FenceScope:
    return fence_scope(data_dir=data, home=world.home, chat_dir=world.chat_a, opened=None, always=always, once=[], readable_private=[], code_dirs=[])


def test_a_fifo_does_not_freeze_the_scope(world: World) -> None:
    """Opening a FIFO for reading blocks until a writer comes: the path check must never wait for one."""
    fifo = world.elsewhere / "pipe"
    os.mkfifo(fifo)
    done = threading.Event()

    def check() -> None:
        safe_writable(fifo / "child", world.data, world.home)
        safe_writable(fifo, world.data, world.home)
        done.set()

    thread = threading.Thread(target=check, daemon=True)
    thread.start()
    finished = done.wait(5)
    if not finished:  # let the stuck thread go so the test run can end
        with contextlib.suppress(OSError):
            os.close(os.open(fifo, os.O_WRONLY | os.O_NONBLOCK))
    assert finished, "safe_writable blocked on a FIFO"


def _linked_data(world: World) -> tuple[Path, Path]:
    """A data folder reached through a link (`~/.margin` -> another drive): the link spelling and a chat in it."""
    real = world.root / "ext" / "margin"
    (real / "workspaces" / "w" / "chats" / "z" / "work").mkdir(parents=True)
    link = world.root / "link-margin"
    link.symlink_to(real)
    return link, link / "workspaces" / "w" / "chats" / "z"


def test_a_data_folder_behind_a_link_still_gives_its_chats_work(world: World) -> None:
    link, chat = _linked_data(world)
    scope = fence_scope(data_dir=link, home=world.home, chat_dir=chat, opened=None, always=[], once=[], readable_private=[], code_dirs=[])
    assert scope.writable == (Path(os.path.realpath(chat / "work")),)


def test_a_link_below_a_linked_data_folder_is_still_refused(world: World) -> None:
    link, chat = _linked_data(world)
    real_chats = Path(os.path.realpath(link)) / "workspaces" / "w" / "chats"
    (real_chats / "b" / "work").mkdir(parents=True)
    (real_chats / "c").symlink_to(real_chats / "b")
    sneaky = link / "workspaces" / "w" / "chats" / "c"
    assert fence_scope(data_dir=link, home=world.home, chat_dir=sneaky, opened=None, always=[], once=[], readable_private=[], code_dirs=[]).writable == ()


@pytest.mark.parametrize("bad", ["work", "rel/a"])
def test_relative_chat_folder_is_an_error(world: World, bad: str) -> None:
    with pytest.raises(ValueError, match="chat folder"):
        _scope_for_chat(world, Path(bad))
