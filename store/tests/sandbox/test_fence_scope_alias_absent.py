"""Tests for fence_scope.py: safe_writable must refuse paths inside alias names that do not exist yet (board C-249)."""

from __future__ import annotations

import os
from pathlib import Path

import pytest
from fence_world import World, build_world

from chatstore.fence_scope import safe_writable


@pytest.fixture
def world(tmp_path: Path) -> World:
    return build_world(tmp_path)


def test_alias_name_missing_entirely_is_not_writable(world: World) -> None:
    """(1) home/.llama-ui-lab does not exist: a path inside it is NOT writable."""
    alias = world.home / ".llama-ui-lab"
    alias.unlink()  # build_world creates it as a symlink; remove it so the name is absent
    assert not alias.exists()
    assert not safe_writable(alias / "x", world.data, world.home)


def test_alias_symlink_to_missing_target_is_not_writable(world: World) -> None:
    """(2) The alias is a symlink to a missing target: path inside it is NOT writable."""
    alias = world.home / ".llama-ui-lab"
    alias.unlink()  # remove the existing symlink
    alias.symlink_to(world.home / "nonexistent-target")
    assert not safe_writable(alias / "x", world.data, world.home)


def test_sibling_alias_missing_is_not_writable(world: World) -> None:
    """(3) The data folder's own sibling alias (data_dir.parent / name) missing: path inside it is NOT writable."""
    # data_dir is world.data = home/.margin; its parent is home
    # .margin exists, but let's test the other alias name at the same level
    alias = world.data.parent / ".llama-ui-lab"
    alias.unlink()  # remove the symlink that build_world creates
    assert not alias.exists()
    assert not safe_writable(alias / "x", world.data, world.home)


def test_path_next_to_alias_is_still_writable(world: World) -> None:
    """(4) A path next to the alias (home/other/x) IS still writable."""
    other = world.home / "other" / "x"
    assert safe_writable(other, world.data, world.home)


def test_parent_of_alias_name_stays_not_writable(world: World) -> None:
    """(5) The parent of the alias name (home itself) stays not writable as before."""
    assert not safe_writable(world.home, world.data, world.home)


def test_alias_exists_still_refused(world: World) -> None:
    """(6) Alias exists as before: still refused."""
    # In the default world, .llama-ui-lab is a symlink to .margin (which exists)
    alias = world.home / ".llama-ui-lab"
    assert alias.exists()
    assert not safe_writable(alias, world.data, world.home)
    assert not safe_writable(alias / "workspaces", world.data, world.home)