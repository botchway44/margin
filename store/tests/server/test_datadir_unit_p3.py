from pathlib import Path
from chatstore.datadir import main


def test_print_flag_returns_zero_and_prints_path(tmp_path, capsys):
    ret = main(["--home", str(tmp_path), "--print"])
    assert ret == 0
    captured = capsys.readouterr()
    assert str(tmp_path / ".margin") in captured.out


def test_fresh_home_returns_zero_no_output(tmp_path, capsys):
    ret = main(["--home", str(tmp_path)])
    assert ret == 0
    captured = capsys.readouterr()
    assert captured.out == ""


def test_migrate_moves_legacy_folder(tmp_path, capsys):
    old = tmp_path / ".llama-ui-lab"
    old.mkdir()
    (old / "chats.db").write_text("data")
    ret = main(["--home", str(tmp_path), "--store-port", "0"])
    assert ret == 0
    captured = capsys.readouterr()
    assert "moved" in captured.out
    assert (tmp_path / ".margin").is_dir()
    assert (tmp_path / ".margin" / "chats.db").read_text() == "data"
    assert (tmp_path / ".llama-ui-lab").is_symlink()


def test_both_dirs_exist_warns(tmp_path, capsys):
    (tmp_path / ".margin").mkdir()
    (tmp_path / ".llama-ui-lab").mkdir()
    ret = main(["--home", str(tmp_path), "--store-port", "0"])
    assert ret == 0
    captured = capsys.readouterr()
    assert "both" in captured.out


def test_margin_data_dir_env_skips_migration(tmp_path, capsys, monkeypatch):
    monkeypatch.setenv("MARGIN_DATA_DIR", str(tmp_path / "custom"))
    old = tmp_path / ".llama-ui-lab"
    old.mkdir()
    ret = main(["--home", str(tmp_path)])
    assert ret == 0
    captured = capsys.readouterr()
    assert captured.out == ""
    assert old.is_dir()
    assert not (tmp_path / ".margin").exists()


def test_current_dir_returns_zero_no_output(tmp_path, capsys):
    (tmp_path / ".margin").mkdir()
    ret = main(["--home", str(tmp_path)])
    assert ret == 0
    captured = capsys.readouterr()
    assert captured.out == ""
