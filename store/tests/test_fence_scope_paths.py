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


def _both_layout(world: World) -> Path:
    """`datadir.py` leaves BOTH `~/.margin` and `~/.llama-ui-lab` as real folders when it finds both: make `~/.llama-ui-lab` a real folder with an old chat in it."""
    (world.home / ".llama-ui-lab").unlink()
    old_chat = world.home / ".llama-ui-lab" / "workspaces" / "w" / "chats" / "a"
    old_chat.mkdir(parents=True)
    return old_chat


def _writable_with(world: World, data: Path, always: list[Path]) -> tuple[Path, ...]:
    return fence_scope(data_dir=data, home=world.home, chat_dir=world.chat_a, opened=None, always=always, once=[], readable_private=[], code_dirs=[]).writable


def test_both_folders_real_old_alias_is_not_writable(world: World) -> None:
    old_chat = _both_layout(world)
    old = world.home / ".llama-ui-lab"
    assert not safe_writable(old, world.data, world.home)
    assert not safe_writable(old_chat, world.data, world.home)
    assert _writable_with(world, world.data, [old_chat, old]) == (Path(os.path.realpath(world.work)),)


def test_both_folders_real_alias_is_in_the_deny_names(world: World) -> None:
    _both_layout(world)
    names = fence_scope(data_dir=world.data, home=world.home, chat_dir=world.chat_a, opened=None, always=[], once=[], readable_private=[], code_dirs=[]).data_names
    assert Path(os.path.realpath(world.home / ".llama-ui-lab")) in names


def test_data_dir_elsewhere_makes_the_real_dot_margin_an_alias(world: World, tmp_path_factory: pytest.TempPathFactory) -> None:
    """MARGIN_DATA_DIR points elsewhere; the real `~/.margin` (old data) still must not be writable."""
    elsewhere = tmp_path_factory.mktemp("custom") / "data"
    elsewhere.mkdir()
    (world.home / ".llama-ui-lab").unlink()
    assert not safe_writable(world.home / ".margin" / "schedule", elsewhere, world.home)
    assert not safe_writable(world.home / ".margin", elsewhere, world.home)
    assert _writable_with(world, elsewhere, [world.home / ".margin" / "schedule"]) == ()


def test_alias_in_another_spelling_is_not_writable(world: World) -> None:
    if not (world.home / ".MARGIN").exists():
        pytest.skip("this disk is case-sensitive: there is no other spelling of an alias to test")
    _both_layout(world)
    assert not safe_writable(world.home / ".LLAMA-UI-LAB" / "workspaces", world.data, world.home)
    assert not safe_writable(Path(str(world.home / ".llama-ui-lab").upper()), world.data, world.home)


def test_a_missing_alias_does_not_block_other_folders(world: World) -> None:
    (world.home / ".llama-ui-lab").unlink()
    assert safe_writable(world.elsewhere, world.data, world.home)
