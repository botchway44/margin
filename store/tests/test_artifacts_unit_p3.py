import pytest
from pathlib import Path
from chatstore.artifacts import resolve, open_file, ArtifactError


def test_resolve_normal_file(tmp_path: Path):
    f = tmp_path / "hello.txt"
    f.write_text("hi")
    result = resolve(tmp_path, "hello.txt")
    assert result == f.resolve()


def test_open_file_returns_bytes_and_content_type(tmp_path: Path):
    f = tmp_path / "pic.png"
    f.write_bytes(b"\x89PNG fake")
    data, ct = open_file(tmp_path, "pic.png")
    assert data == b"\x89PNG fake"
    assert ct == "image/png"


def test_open_file_text_fallback(tmp_path: Path):
    f = tmp_path / "notes.md"
    f.write_text("# hello")
    data, ct = open_file(tmp_path, "notes.md")
    assert data == b"# hello"
    assert ct == "text/plain; charset=utf-8"


def test_resolve_rejects_absolute_path(tmp_path: Path):
    with pytest.raises(ArtifactError):
        resolve(tmp_path, "/etc/passwd")


def test_resolve_rejects_traversal(tmp_path: Path):
    with pytest.raises(ArtifactError):
        resolve(tmp_path, "../../etc/passwd")


def test_resolve_rejects_hidden_file(tmp_path: Path):
    f = tmp_path / ".secret"
    f.write_text("nope")
    with pytest.raises(ArtifactError):
        resolve(tmp_path, ".secret")
