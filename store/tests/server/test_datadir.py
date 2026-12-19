"""The data folder: ~/.margin, moved once from ~/.llama-ui-lab. Every test uses a throwaway HOME, never the real one."""

import socket
import sqlite3
from pathlib import Path

import pytest

from chatstore import datadir


OPEN: list[sqlite3.Connection] = []  # kept open on purpose, so the -wal and -shm files stay


def make_old(home: Path) -> Path:
    old = home / ".llama-ui-lab"
    (old / "schedule").mkdir(parents=True)
    (old / "schedule" / "jobs.json").write_text('{"jobs": []}')
    (old / "memory").mkdir()
    (old / "memory" / "rules.md").write_text("keep me")
    db = sqlite3.connect(old / "chats.db")
    db.execute("pragma journal_mode=wal")
    db.execute("create table t (x text)")
    db.execute("insert into t values ('hello')")
    db.commit()
    OPEN.append(db)  # like a store that did not stop cleanly: the -wal and -shm files stay next to the database
    return old


def never_running(_port: int) -> bool:
    return False


def always_running(_port: int) -> bool:
    return True


def test_names() -> None:
    assert datadir.NAME == ".margin"
    assert datadir.LEGACY_NAME == ".llama-ui-lab"


def test_fresh_home_uses_margin_and_creates_nothing(tmp_path: Path) -> None:
    assert datadir.data_dir(tmp_path) == tmp_path / ".margin"
    result = datadir.migrate(tmp_path, probe=never_running)
    assert result.status == "fresh"
    assert list(tmp_path.iterdir()) == []


def test_only_new_is_left_alone(tmp_path: Path) -> None:
    (tmp_path / ".margin").mkdir()
    (tmp_path / ".margin" / "x").write_text("1")
    assert datadir.migrate(tmp_path, probe=never_running).status == "current"
    assert datadir.data_dir(tmp_path) == tmp_path / ".margin"
    assert (tmp_path / ".margin" / "x").read_text() == "1"
    assert not (tmp_path / ".llama-ui-lab").exists()


def test_only_old_is_moved_once_with_a_link_and_a_note(tmp_path: Path) -> None:
    old = make_old(tmp_path)
    before = {p.name: p.read_bytes() for p in old.iterdir() if p.is_file()}
    assert datadir.data_dir(tmp_path) == old  # until it is moved the old folder is the one in use
    result = datadir.migrate(tmp_path, probe=never_running)
    new = tmp_path / ".margin"
    assert result.status == "moved"
    assert new.is_dir() and not new.is_symlink()
    assert old.is_symlink() and old.resolve() == new.resolve()  # old tools and scripts still find it
    assert (new / "MIGRATED").is_file()
    assert "llama-ui-lab" in (new / "MIGRATED").read_text()
    assert (new / "schedule" / "jobs.json").read_text() == '{"jobs": []}'
    assert (new / "memory" / "rules.md").read_text() == "keep me"
    assert datadir.data_dir(tmp_path) == new
    # the second run changes nothing
    assert datadir.migrate(tmp_path, probe=never_running).status == "current"
    for name, data in before.items():
        assert (new / name).read_bytes() == data


def test_database_and_its_wal_and_shm_move_together(tmp_path: Path) -> None:
    old = make_old(tmp_path)
    names = sorted(p.name for p in old.iterdir() if p.name.startswith("chats.db"))
    assert "chats.db-wal" in names and "chats.db-shm" in names, names  # the setup really has them
    sizes = {n: (old / n).stat().st_size for n in names}
    datadir.migrate(tmp_path, probe=never_running)
    new = tmp_path / ".margin"
    assert sorted(p.name for p in new.iterdir() if p.name.startswith("chats.db")) == names
    assert {n: (new / n).stat().st_size for n in names} == sizes
    copy = sqlite3.connect(new / "chats.db")
    assert copy.execute("select x from t").fetchall() == [("hello",)]  # the row lives in the WAL until a checkpoint


def test_a_running_store_blocks_the_move(tmp_path: Path) -> None:
    old = make_old(tmp_path)
    result = datadir.migrate(tmp_path, probe=always_running)
    assert result.status == "running"
    assert "quit" in result.message.lower()
    assert old.is_dir() and not old.is_symlink()
    assert not (tmp_path / ".margin").exists()
    assert datadir.data_dir(tmp_path) == old


def test_both_exist_uses_new_warns_and_never_merges(tmp_path: Path) -> None:
    old = make_old(tmp_path)
    new = tmp_path / ".margin"
    new.mkdir()
    (new / "only-new").write_text("n")
    result = datadir.migrate(tmp_path, probe=never_running)
    assert result.status == "both"
    assert "not merge" in result.message.lower()
    assert datadir.data_dir(tmp_path) == new
    assert not old.is_symlink() and (old / "chats.db").exists()
    assert sorted(p.name for p in new.iterdir()) == ["only-new"]


def test_nothing_is_deleted_when_the_rename_fails(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    old = make_old(tmp_path)

    def broken(src: object, dst: object) -> None:
        raise OSError("disk says no")

    monkeypatch.setattr(datadir.os, "rename", broken)
    result = datadir.migrate(tmp_path, probe=never_running)
    assert result.status == "failed"
    assert "disk says no" in result.message
    assert (old / "chats.db").exists() and (old / "memory" / "rules.md").exists()
    assert not (tmp_path / ".margin").exists()
    assert datadir.data_dir(tmp_path) == old


def test_a_failed_link_still_leaves_the_data_safe_in_the_new_folder(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    make_old(tmp_path)

    def broken(src: object, dst: object, *a: object, **k: object) -> None:
        raise OSError("no links")

    monkeypatch.setattr(datadir.os, "symlink", broken)
    result = datadir.migrate(tmp_path, probe=never_running)
    assert result.status == "moved"
    assert "link" in result.message.lower()
    assert (tmp_path / ".margin" / "memory" / "rules.md").read_text() == "keep me"


def test_an_old_symlink_already_pointing_at_new_is_current(tmp_path: Path) -> None:
    new = tmp_path / ".margin"
    new.mkdir()
    (tmp_path / ".llama-ui-lab").symlink_to(new)
    assert datadir.migrate(tmp_path, probe=never_running).status == "current"


def test_default_probe_sees_a_listening_port() -> None:
    server = socket.socket()
    server.bind(("127.0.0.1", 0))
    server.listen(1)
    try:
        assert datadir.store_is_running(server.getsockname()[1]) is True
    finally:
        server.close()
    free = socket.socket()
    free.bind(("127.0.0.1", 0))
    port = free.getsockname()[1]
    free.close()
    assert datadir.store_is_running(port) is False


def test_the_command_line_prints_one_line_and_never_fails(tmp_path: Path, capsys: pytest.CaptureFixture[str]) -> None:
    make_old(tmp_path)
    code = datadir.main(["--home", str(tmp_path), "--store-port", "1"])
    assert code == 0
    assert "moved" in capsys.readouterr().out.lower()


def test_an_override_folder_wins_and_is_never_migrated(tmp_path: Path, monkeypatch: pytest.MonkeyPatch, capsys: pytest.CaptureFixture[str]) -> None:
    make_old(tmp_path)
    monkeypatch.setenv("MARGIN_DATA_DIR", str(tmp_path / "scratch"))
    assert datadir.data_dir() == tmp_path / "scratch"
    monkeypatch.setenv("HOME", str(tmp_path))
    assert datadir.main(["--store-port", "1"]) == 0
    assert (tmp_path / ".llama-ui-lab").is_dir() and not (tmp_path / ".llama-ui-lab").is_symlink()
    assert not (tmp_path / ".margin").exists()


def test_print_shows_the_folder_in_use_and_moves_nothing(tmp_path: Path, capsys: pytest.CaptureFixture[str]) -> None:
    old = make_old(tmp_path)
    assert datadir.main(["--home", str(tmp_path), "--print"]) == 0
    assert capsys.readouterr().out.strip() == str(old)
    assert old.is_dir() and not old.is_symlink()
