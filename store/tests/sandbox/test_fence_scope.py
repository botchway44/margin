"""Unit tests for fence_scope.py (docs/plans/shell-fence.md S2): which folders a fenced command may change and which private ones it may read."""

from __future__ import annotations

import os
from pathlib import Path

import pytest
from fence_world import World, build_world, fenced_scope

from chatstore import fence_scope as fence_scope_module
from chatstore.fence_scope import FenceScope, fence_scope, safe_writable


@pytest.fixture
def world(tmp_path: Path) -> World:
    return build_world(tmp_path)


def _scope(
    world: World,
    *,
    opened: Path | None = None,
    always: list[Path] | None = None,
    once: list[Path] | None = None,
    readable_private: list[Path] | None = None,
    code_dirs: list[Path] | None = None,
) -> FenceScope:
    return fence_scope(
        data_dir=world.data,
        home=world.home,
        chat_dir=world.chat_a,
        opened=opened,
        always=always or [],
        once=once or [],
        readable_private=readable_private or [],
        code_dirs=code_dirs or [],
    )


def test_writable_is_work_plus_attached(world: World) -> None:
    other = world.root / "other"
    other.mkdir()
    scope = _scope(world, opened=world.elsewhere, always=[other], once=[world.root / "once"])
    assert scope.writable == (Path(os.path.realpath(world.work)), Path(os.path.realpath(world.elsewhere)), Path(os.path.realpath(other)), Path(os.path.realpath(world.root / "once")))
    assert scope.cwd == Path(os.path.realpath(world.elsewhere))


def test_cwd_is_work_when_nothing_opened(world: World) -> None:
    scope = fenced_scope(world)
    assert scope.cwd == scope.writable[0] == Path(os.path.realpath(world.work))


def test_chat_folder_itself_is_never_writable(world: World) -> None:
    scope = _scope(world, always=[world.chat_a], once=[world.chat_a / "jobs"], opened=world.chat_a)
    assert scope.writable == (Path(os.path.realpath(world.work)),)
    assert scope.cwd == Path(os.path.realpath(world.work))


@pytest.mark.parametrize("name", ["slash", "home", "data", "inside_data", "parent_of_data", "alias"])
def test_unsafe_folders_are_never_listed(world: World, name: str) -> None:
    bad = {
        "slash": Path("/"),
        "home": world.home,
        "data": world.data,
        "inside_data": world.data / "workspaces",
        "parent_of_data": world.root,
        "alias": world.home / ".llama-ui-lab",
    }[name]
    for scope in (_scope(world, always=[bad]), _scope(world, once=[bad])):
        assert scope.writable == (Path(os.path.realpath(world.work)),)
    assert _scope(world, opened=bad).cwd == Path(os.path.realpath(world.work))


def test_link_to_data_folder_is_not_listed(world: World) -> None:
    link = world.elsewhere / "sneaky"
    link.symlink_to(world.data / "schedule")
    assert not safe_writable(link, world.data, world.home)
    assert _scope(world, always=[link]).writable == (Path(os.path.realpath(world.work)),)


def test_link_is_listed_by_its_real_place(world: World) -> None:
    link = world.root / "shortcut"
    link.symlink_to(world.elsewhere)
    assert _scope(world, always=[link]).writable[-1] == Path(os.path.realpath(world.elsewhere))


def test_work_that_is_a_link_to_another_chat_is_dropped(world: World) -> None:
    other = world.data / "workspaces" / "w" / "chats" / "b"
    chat = world.data / "workspaces" / "w" / "chats" / "c"
    chat.mkdir()
    (chat / "work").symlink_to(other)
    scope = fence_scope(data_dir=world.data, home=world.home, chat_dir=chat, opened=None, always=[], once=[], readable_private=[], code_dirs=[])
    assert scope.writable == ()


def test_chat_folder_outside_the_data_folder_gets_no_work(world: World) -> None:
    scope = fence_scope(data_dir=world.data, home=world.home, chat_dir=world.elsewhere, opened=None, always=[], once=[], readable_private=[], code_dirs=[])
    assert scope.writable == ()


def test_no_repeats(world: World) -> None:
    scope = _scope(world, opened=world.elsewhere, always=[world.elsewhere], once=[world.elsewhere, world.work])
    assert len(set(scope.writable)) == len(scope.writable) == 2


@pytest.mark.parametrize("bad", ["", "relative/dir", "a\x00b"])
def test_odd_paths_are_not_writable(world: World, bad: str) -> None:
    assert not safe_writable(Path(bad), world.data, world.home)
    assert _scope(world, always=[Path(bad)]).writable == (Path(os.path.realpath(world.work)),)


def test_safe_writable_basics(world: World) -> None:
    assert safe_writable(world.elsewhere, world.data, world.home)
    assert safe_writable(world.root / "not-made-yet", world.data, world.home)
    assert not safe_writable(Path("/"), world.data, world.home)
    assert not safe_writable(world.home, world.data, world.home)
    assert not safe_writable(world.work, world.data, world.home)  # the work folder is added by fence_scope itself, never by safe_writable


def test_data_names_include_aliases_real_and_as_written(world: World) -> None:
    names = fenced_scope(world).data_names
    assert world.data in names
    assert Path(os.path.realpath(world.data)) in names
    assert world.home / ".llama-ui-lab" in names
    assert len(set(names)) == len(names)


def test_data_names_for_a_data_folder_that_is_itself_a_link(world: World) -> None:
    link = world.root / "linked-margin"
    link.symlink_to(world.data)
    names = fence_scope(data_dir=link, home=world.home, chat_dir=world.chat_a, opened=None, always=[], once=[], readable_private=[], code_dirs=[]).data_names
    assert link in names and Path(os.path.realpath(world.data)) in names


def test_readable_private_only_inside_the_data_folder(world: World) -> None:
    mine = world.data / "workspaces" / "w" / "rules.md"
    scope = _scope(world, readable_private=[world.chat_a, mine, world.data, world.root, world.elsewhere, Path("rel"), world.chat_a])
    assert scope.readable_private == (Path(os.path.realpath(world.chat_a)), Path(os.path.realpath(mine)))


def test_deny_write_extra_is_real_and_deduplicated(world: World) -> None:
    link = world.root / "repo-link"
    link.symlink_to(world.repo)
    scope = _scope(world, code_dirs=[world.repo, link, Path("rel")])
    assert scope.deny_write_extra == (Path(os.path.realpath(world.repo)),)


def test_case_changed_data_folder_is_not_writable(world: World) -> None:
    other_case = world.home / ".MARGIN"
    if not other_case.exists():
        pytest.skip("this disk is case-sensitive")
    assert not safe_writable(other_case / "schedule", world.data, world.home)
    assert not safe_writable(Path(str(world.home).upper()), world.data, world.home)


def test_home_is_unsafe_even_when_the_data_folder_is_elsewhere(world: World) -> None:
    data = world.root / "somewhere" / "data"
    data.mkdir(parents=True)
    assert not safe_writable(world.home, data, world.home)
    assert safe_writable(world.elsewhere, data, world.home)


def _scope_for_chat(world: World, chat_dir: Path) -> FenceScope:
    return fence_scope(data_dir=world.data, home=world.home, chat_dir=chat_dir, opened=None, always=[], once=[], readable_private=[], code_dirs=[])


def _chats(world: World) -> Path:
    return world.data / "workspaces" / "w" / "chats"


def test_chat_folder_that_is_a_link_to_another_chat_gets_no_work(world: World) -> None:
    (_chats(world) / "c").symlink_to(_chats(world) / "b")
    (_chats(world) / "b" / "work").mkdir()
    assert _scope_for_chat(world, _chats(world) / "c").writable == ()


def test_chat_folder_under_a_linked_workspace_gets_no_work(world: World) -> None:
    (world.data / "workspaces" / "w2").symlink_to(world.data / "workspaces" / "w")
    (_chats(world) / "b" / "work").mkdir()
    assert _scope_for_chat(world, world.data / "workspaces" / "w2" / "chats" / "b").writable == ()


def test_chat_folder_with_dotdot_gets_no_work(world: World) -> None:
    (_chats(world) / "b" / "work").mkdir()
    assert _scope_for_chat(world, world.chat_a / ".." / "b").writable == ()


def test_chat_folder_of_the_wrong_shape_gets_no_work(world: World) -> None:
    assert _scope_for_chat(world, world.data / "schedule").writable == ()
    assert _scope_for_chat(world, world.data / "workspaces" / "w").writable == ()


@pytest.mark.parametrize("bad", [Path(""), Path(".")])
def test_empty_chat_folder_is_an_error(world: World, bad: Path) -> None:
    with pytest.raises(ValueError, match="chat folder"):
        _scope_for_chat(world, bad)


def _insensitive(world: World) -> bool:
    return (world.home / ".MARGIN").exists()


def test_readable_private_drops_the_data_folder_in_any_spelling(world: World) -> None:
    if not _insensitive(world):
        pytest.skip("this disk is case-sensitive: there is no other spelling of the data folder to test")
    spellings = [world.home / ".MARGIN", Path(str(world.data).upper()), world.home / ".LLAMA-UI-LAB"]
    assert _scope(world, readable_private=spellings).readable_private == ()
    assert _scope(world, readable_private=[world.home / ".MARGIN" / "WORKSPACES"]).readable_private == (Path(os.path.realpath(world.data / "workspaces")),)


def test_readable_private_drops_a_hard_alias_of_the_data_folder(world: World) -> None:
    link = world.elsewhere / "d"
    link.symlink_to(world.data)
    assert _scope(world, readable_private=[link]).readable_private == ()


def test_deny_lines_use_the_disks_spelling_of_a_mis_cased_data_folder(world: World) -> None:
    if not _insensitive(world):
        pytest.skip("this disk is case-sensitive: a mis-cased path does not name the data folder")
    scope = fence_scope(data_dir=world.home / ".MARGIN", home=world.home, chat_dir=world.chat_a, opened=None, always=[], once=[], readable_private=[], code_dirs=[world.root / "REPO"])
    assert world.data in scope.data_names
    assert scope.deny_write_extra == (Path(os.path.realpath(world.repo)),)


def test_home_in_another_spelling_is_not_writable(world: World) -> None:
    link = world.elsewhere / "h"
    link.symlink_to(world.home)
    assert not safe_writable(link, world.data, world.home)
    if _insensitive(world):
        assert not safe_writable(Path(str(world.home).upper()), world.data, world.home)


def test_samestat_alone_drops_the_data_folder_when_the_disk_spelling_lookup_misses(world: World, monkeypatch: pytest.MonkeyPatch) -> None:
    """Second line of defence: even if the disk-spelling lookup returns the text unchanged, asking the disk (samestat) still recognises the data folder."""
    if not _insensitive(world):
        pytest.skip("this disk is case-sensitive: there is no other spelling of the data folder to test")
    monkeypatch.setattr(fence_scope_module, "_disk_spelling", lambda path: path)
    assert _scope(world, readable_private=[world.home / ".MARGIN"]).readable_private == ()
