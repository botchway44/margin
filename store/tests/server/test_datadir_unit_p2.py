import os
from pathlib import Path

import pytest

from chatstore.datadir import data_dir, migrate, NAME, LEGACY_NAME


class TestDdataDir:
    def test_returns_new_when_new_exists(self, tmp_path: Path):
        new = tmp_path / NAME
        new.mkdir()
        assert data_dir(home=tmp_path) == new

    def test_returns_old_when_only_old_exists(self, tmp_path: Path):
        old = tmp_path / LEGACY_NAME
        old.mkdir()
        assert data_dir(home=tmp_path) == old

    def test_returns_new_when_neither_exists(self, tmp_path: Path):
        assert data_dir(home=tmp_path) == tmp_path / NAME

    def test_env_override(self, tmp_path: Path, monkeypatch: pytest.MonkeyPatch):
        custom = tmp_path / "custom"
        monkeypatch.setenv("MARGIN_DATA_DIR", str(custom))
        assert data_dir() == custom


class TestMigrate:
    def test_fresh_when_nothing_exists(self, tmp_path: Path):
        result = migrate(home=tmp_path, probe=lambda port: False)
        assert result.status == "fresh"

    def test_current_when_only_new_exists(self, tmp_path: Path):
        new = tmp_path / NAME
        new.mkdir()
        result = migrate(home=tmp_path, probe=lambda port: False)
        assert result.status == "current"

    def test_both_when_both_exist(self, tmp_path: Path):
        new = tmp_path / NAME
        new.mkdir()
        old = tmp_path / LEGACY_NAME
        old.mkdir()
        result = migrate(home=tmp_path, probe=lambda port: False)
        assert result.status == "both"

    def test_running_when_store_is_up(self, tmp_path: Path):
        old = tmp_path / LEGACY_NAME
        old.mkdir()
        result = migrate(home=tmp_path, probe=lambda port: True)
        assert result.status == "running"

    def test_moved_when_only_old_exists_and_store_down(self, tmp_path: Path):
        old = tmp_path / LEGACY_NAME
        old.mkdir()
        (old / "chats.db").write_text("data")
        result = migrate(home=tmp_path, probe=lambda port: False)
        assert result.status == "moved"
        new = tmp_path / NAME
        assert new.is_dir()
        assert (new / "chats.db").read_text() == "data"
        assert (new / "MIGRATED").exists()
        assert (tmp_path / LEGACY_NAME).is_symlink()
