"""A Word file (.docx) is a document the viewer opens as a page, so the store names it that and serves it with its own content type: never as text, which
showed a zip's bytes as junk in the Files tab. Everything else about serving stays: the same path rules, the same size limit, and a file that cannot run."""

import os
import zipfile
from pathlib import Path

import pytest

from chatstore import artifacts
from chatstore.artifacts import ArtifactError, kind_of, listing, open_file

DOCX_TYPE = "application/vnd.openxmlformats-officedocument.wordprocessingml.document"


def make_docx(path: Path, body: str = "<w:p><w:r><w:t>Hello</w:t></w:r></w:p>") -> None:
    with zipfile.ZipFile(path, "w", zipfile.ZIP_DEFLATED) as z:
        z.writestr("[Content_Types].xml", "<Types/>")
        z.writestr("word/document.xml", f"<w:document><w:body>{body}</w:body></w:document>")


@pytest.fixture
def work(tmp_path: Path) -> Path:
    root = tmp_path / "work"
    (root / "sub").mkdir(parents=True)
    make_docx(root / "report.docx")
    make_docx(root / "sub" / "Notes.DOCX")
    (tmp_path / "outside.docx").write_bytes(b"PK\x03\x04not yours")
    os.symlink(tmp_path / "outside.docx", root / "link.docx")
    return root


def test_docx_is_a_document_whatever_the_case() -> None:
    assert kind_of("report.docx") == "document"
    assert kind_of("Notes.DOCX") == "document"


def test_other_word_formats_stay_out_of_scope() -> None:
    assert [kind_of(n) for n in ("a.doc", "b.xlsx", "c.pptx", "d.docm", "e.dotx")] == ["other"] * 5


def test_docx_is_served_with_its_own_content_type_and_its_exact_bytes(work: Path) -> None:
    data, kind = open_file(work, "report.docx")
    assert kind == DOCX_TYPE
    assert data == (work / "report.docx").read_bytes() and data.startswith(b"PK")
    assert open_file(work, "sub/Notes.DOCX")[1] == DOCX_TYPE


def test_docx_is_never_served_as_text(work: Path) -> None:
    assert not open_file(work, "report.docx")[1].startswith("text/")


def test_listing_gives_a_docx_no_preview_of_zip_bytes(work: Path) -> None:
    rows = {r["path"]: r for r in listing(work)}
    assert set(rows) == {"report.docx", "sub/Notes.DOCX"}  # the link is not followed
    for row in rows.values():
        assert row["kind"] == "document" and row["preview"] == ""


@pytest.mark.parametrize("rel", ["../outside.docx", "/etc/x.docx", "link.docx", "sub/../../outside.docx", "nope.docx", "a\x00.docx"])
def test_docx_paths_that_leave_or_do_not_exist_are_refused(work: Path, rel: str) -> None:
    with pytest.raises(ArtifactError):
        open_file(work, rel)


def test_a_hidden_docx_is_refused(work: Path) -> None:
    make_docx(work / ".hidden.docx")
    with pytest.raises(ArtifactError):
        open_file(work, ".hidden.docx")


def test_a_docx_over_the_size_limit_is_refused(work: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(artifacts, "MAX_SERVE", 100)
    (work / "big.docx").write_bytes(b"PK" + b"0" * 200)
    with pytest.raises(ArtifactError, match="over 10 MB"):
        open_file(work, "big.docx")


def test_a_docx_at_the_limit_is_served(work: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    (work / "edge.docx").write_bytes(b"PK" + b"0" * 98)
    monkeypatch.setattr(artifacts, "MAX_SERVE", 100)
    assert len(open_file(work, "edge.docx")[0]) == 100
