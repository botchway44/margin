from pathlib import Path
from chatstore.artifacts import _preview, listing


def test_preview_text_file(tmp_path: Path) -> None:
    f = tmp_path / "hello.py"
    f.write_text("print('hello')\n# comment", encoding="utf-8")
    result = _preview(tmp_path, f, "code")
    assert "print('hello')" in result
    assert "# comment" in result


def test_preview_returns_empty_for_non_text_kind(tmp_path: Path) -> None:
    f = tmp_path / "photo.png"
    f.write_bytes(b"\x89PNG\r\n\x1a\n")
    assert _preview(tmp_path, f, "image") == ""


def test_preview_returns_empty_for_null_bytes(tmp_path: Path) -> None:
    f = tmp_path / "binary.txt"
    f.write_bytes(b"hello\x00world")
    assert _preview(tmp_path, f, "document") == ""


def test_preview_returns_empty_on_oserror(tmp_path: Path) -> None:
    missing = tmp_path / "nonexistent.txt"
    assert _preview(tmp_path, missing, "document") == ""


def test_listing_returns_empty_for_nonexistent_dir(tmp_path: Path) -> None:
    assert listing(tmp_path / "no_such_dir") == []


def test_listing_skips_hidden_and_returns_newest_first(tmp_path: Path) -> None:
    (tmp_path / "visible.py").write_text("a", encoding="utf-8")
    (tmp_path / ".hidden.txt").write_text("b", encoding="utf-8")
    sub = tmp_path / "sub"
    sub.mkdir()
    (sub / "data.json").write_text("{}", encoding="utf-8")

    rows = listing(tmp_path)
    names = [r["name"] for r in rows]
    assert ".hidden.txt" not in names
    assert "visible.py" in names
    assert "data.json" in names
    # newest first: data.json was created last
    assert rows[0]["name"] == "data.json"
