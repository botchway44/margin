import hashlib
from pathlib import Path

from chatstore.buildid import source_build_id


def test_empty_directory(tmp_path: Path) -> None:
    result = source_build_id(tmp_path)
    assert len(result) == 12
    assert all(c in "0123456789abcdef" for c in result)


def test_single_file(tmp_path: Path) -> None:
    (tmp_path / "a.py").write_text("x = 1\n")
    result = source_build_id(tmp_path)
    assert len(result) == 12
    assert all(c in "0123456789abcdef" for c in result)


def test_deterministic(tmp_path: Path) -> None:
    (tmp_path / "a.py").write_text("x = 1\n")
    (tmp_path / "b.py").write_text("y = 2\n")
    assert source_build_id(tmp_path) == source_build_id(tmp_path)


def test_content_change_changes_id(tmp_path: Path) -> None:
    (tmp_path / "a.py").write_text("x = 1\n")
    id1 = source_build_id(tmp_path)
    (tmp_path / "a.py").write_text("x = 2\n")
    id2 = source_build_id(tmp_path)
    assert id1 != id2


def test_non_py_files_ignored(tmp_path: Path) -> None:
    (tmp_path / "a.py").write_text("x = 1\n")
    id1 = source_build_id(tmp_path)
    (tmp_path / "readme.txt").write_text("hello")
    assert source_build_id(tmp_path) == id1


def test_pycache_excluded(tmp_path: Path) -> None:
    (tmp_path / "a.py").write_text("x = 1\n")
    id1 = source_build_id(tmp_path)
    cache = tmp_path / "__pycache__"
    cache.mkdir()
    (cache / "a.py").write_text("x = 999\n")
    assert source_build_id(tmp_path) == id1


def test_nested_pycache_excluded(tmp_path: Path) -> None:
    sub = tmp_path / "pkg"
    sub.mkdir()
    (sub / "mod.py").write_text("x = 1\n")
    id1 = source_build_id(tmp_path)
    cache = sub / "__pycache__"
    cache.mkdir()
    (cache / "mod.py").write_text("x = 999\n")
    assert source_build_id(tmp_path) == id1


def test_nested_files_included(tmp_path: Path) -> None:
    sub = tmp_path / "pkg"
    sub.mkdir()
    (sub / "mod.py").write_text("x = 1\n")
    id1 = source_build_id(tmp_path)
    (sub / "other.py").write_text("y = 2\n")
    assert source_build_id(tmp_path) != id1


def test_matches_manual_computation(tmp_path: Path) -> None:
    (tmp_path / "a.py").write_text("hello\n")
    (tmp_path / "b.py").write_text("world\n")
    digest = hashlib.sha256()
    for name in sorted(["a.py", "b.py"]):
        digest.update(name.encode() + b"\0" + (tmp_path / name).read_bytes() + b"\0")
    assert source_build_id(tmp_path) == digest.hexdigest()[:12]


def test_path_order_independent_of_creation(tmp_path: Path) -> None:
    (tmp_path / "z.py").write_text("z\n")
    (tmp_path / "a.py").write_text("a\n")
    id1 = source_build_id(tmp_path)
    # Recreate in reverse order in a new directory
    other = tmp_path / "other"
    other.mkdir()
    (other / "a.py").write_text("a\n")
    (other / "z.py").write_text("z\n")
    id2 = source_build_id(other)
    assert id1 == id2


def test_deeply_nested_structure(tmp_path: Path) -> None:
    deep = tmp_path / "a" / "b" / "c"
    deep.mkdir(parents=True)
    (deep / "mod.py").write_text("deep = True\n")
    result = source_build_id(tmp_path)
    assert len(result) == 12
    assert all(c in "0123456789abcdef" for c in result)


def test_binary_file_content(tmp_path: Path) -> None:
    (tmp_path / "bin.py").write_bytes(b"\x00\x01\x02\xff")
    result = source_build_id(tmp_path)
    assert len(result) == 12
    assert all(c in "0123456789abcdef" for c in result)


def test_empty_py_file(tmp_path: Path) -> None:
    (tmp_path / "empty.py").write_text("")
    result = source_build_id(tmp_path)
    assert len(result) == 12
    assert all(c in "0123456789abcdef" for c in result)
