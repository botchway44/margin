import os
from pathlib import Path

import pytest

from chatstore.transfer import MAX_FILES, TransferError, find_folders, transfer


def tree(base: Path):
    a, b = base / "old", base / "new"
    a.mkdir(); b.mkdir()
    (a / "one.py").write_text("1")
    (a / "sub").mkdir(); (a / "sub" / "two.txt").write_text("2")
    (a / ".git").mkdir(); (a / ".git" / "config").write_text("x")
    (a / "node_modules").mkdir(); (a / "node_modules" / "m.js").write_text("x")
    (a / ".hidden").write_text("h")
    return a, b


def test_move_the_named_files_keeps_their_folders_and_leaves_the_rest(tmp_path: Path):
    a, b = tree(tmp_path)
    out = transfer(str(a), str(b), "move", [str(a / "one.py"), str(a / "sub" / "two.txt")])
    assert sorted(out["done"]) == ["one.py", "sub/two.txt"] and out["skipped"] == []
    assert (b / "one.py").read_text() == "1" and (b / "sub" / "two.txt").read_text() == "2"
    assert not (a / "one.py").exists() and (a / ".hidden").exists()  # moved ones are gone, the rest stays


def test_copy_keeps_the_originals(tmp_path: Path):
    a, b = tree(tmp_path)
    out = transfer(str(a), str(b), "copy", [str(a / "one.py")])
    assert out["done"] == ["one.py"] and (a / "one.py").exists() and (b / "one.py").exists()


def test_all_skips_hidden_and_build_folders(tmp_path: Path):
    a, b = tree(tmp_path)
    out = transfer(str(a), str(b), "copy", everything=True)
    assert sorted(out["done"]) == ["one.py", "sub/two.txt"]
    assert not (b / ".git").exists() and not (b / "node_modules").exists() and not (b / ".hidden").exists()


def test_nothing_is_ever_overwritten(tmp_path: Path):
    a, b = tree(tmp_path)
    (b / "one.py").write_text("MINE")
    out = transfer(str(a), str(b), "move", [str(a / "one.py")])
    assert out["done"] == [] and out["skipped"] == [{"file": "one.py", "reason": "already exists in the new folder"}]
    assert (b / "one.py").read_text() == "MINE" and (a / "one.py").read_text() == "1"  # neither side was touched


def test_a_file_outside_the_old_folder_or_a_link_out_of_it_is_refused(tmp_path: Path):
    a, b = tree(tmp_path)
    secret = tmp_path / "secret.txt"
    secret.write_text("s")
    os.symlink(secret, a / "link.txt")
    out = transfer(str(a), str(b), "move", [str(secret), str(a / "link.txt"), str(a / "missing.py"), str(a / "sub")])
    assert out["done"] == []
    assert {s["reason"] for s in out["skipped"]} == {"not a file inside the old folder", "not found"}
    assert secret.read_text() == "s" and not (b / "secret.txt").exists() and not (b / "link.txt").exists()


def test_bad_folders_and_modes_are_refused(tmp_path: Path):
    a, b = tree(tmp_path)
    for args in ((str(a), str(a), "move"), (str(a), str(tmp_path / "nope"), "move"), (str(tmp_path / "nope"), str(b), "move"), ("rel", str(b), "move"), (str(a), str(b), "delete"), ("/", str(b), "move"), (str(Path.home()), str(b), "move")):
        with pytest.raises(TransferError):
            transfer(*args)
    assert (a / "one.py").exists()


def test_too_many_files_are_refused_before_anything_moves(tmp_path: Path):
    a, b = tree(tmp_path)
    for i in range(MAX_FILES + 1):
        (a / f"f{i}.txt").write_text("x")
    with pytest.raises(TransferError, match="more than"):
        transfer(str(a), str(b), "move", everything=True)
    assert (a / "f0.txt").exists() and not (b / "f0.txt").exists()


def test_all_does_not_recurse_into_a_new_folder_that_sits_inside_the_old_one(tmp_path: Path):
    a = tmp_path / "old"
    a.mkdir(); (a / "x.txt").write_text("x")
    b = a / "inner"
    b.mkdir()
    out = transfer(str(a), str(b), "copy", everything=True)
    assert out["done"] == ["x.txt"] and not (b / "inner").exists()


def test_find_a_folder_from_a_short_name_and_do_not_guess_between_several(tmp_path: Path):
    for p in ("Documents/Github/my-project", "Documents/School/my-project", "Documents/Github/other"):
        (tmp_path / p).mkdir(parents=True)
    got = lambda t: sorted(Path(x).relative_to(tmp_path.resolve()).as_posix() for x in find_folders(t, tmp_path))
    assert got("Github/my-project") == ["Documents/Github/my-project"]  # unique: the School one does not match
    assert got("documents/github/my-project") == ["Documents/Github/my-project"]  # case does not matter
    assert got("my-project") == ["Documents/Github/my-project", "Documents/School/my-project"]  # two: the caller asks
    assert got("nothing") == [] and got("") == [] and got("../x") == []
    assert find_folders(str(tmp_path / "Documents/Github/my-project"), tmp_path) == [str((tmp_path / "Documents/Github/my-project").resolve())]
    assert find_folders("/no/such/place", tmp_path) == []
