"""Tests for chatstore.pdfread: the store's own PDF reader (text plus page images)."""

from __future__ import annotations

import zlib

from chatstore.pdfread import PdfRead, extract_text, read_pdf, render_pages


def _pdf(pages: list[bytes]) -> bytes:
    """Build a tiny valid PDF with one content stream per page. Content streams are Flate-encoded."""
    # Object 1 is the /Pages node; each page and each content stream gets its own object number.
    kids: list[str] = []
    content_objs: list[tuple[int, bytes]] = []
    n = 2
    for content in pages:
        content_objs.append((n, zlib.compress(content)))
        n += 1
    page_objs: list[bytes] = []
    for cnum, _ in content_objs:
        page_objs.append(f"{n} 0 obj\n<< /Type /Page /Parent 1 0 R /Contents {cnum} 0 R >>\nendobj\n".encode())
        kids.append(f"{n} 0 R")
        n += 1
    stream_objs = [
        f"{cnum} 0 obj\n<< /Length {len(stream)} /Filter /FlateDecode >>\nstream\n".encode() + stream + b"\nendstream\nendobj\n"
        for cnum, stream in content_objs
    ]
    pages_obj = f"1 0 obj\n<< /Type /Pages /Kids [{' '.join(kids)}] /Count {len(kids)} >>\nendobj\n".encode()
    body = b"%PDF-1.4\n" + b"".join(page_objs + stream_objs + [pages_obj])
    body += b"\ntrailer\n<< /Root 1 0 R >>\n%%EOF\n"
    return body


SIMPLE_TEXT = b"BT /F1 12 Tf 72 720 Td (Hello world) Tj ET"
TWO_STRINGS = b"BT [(First) -20 (Second)] TJ ET"
NEWLINE_OP = b"BT (line one) Tj T* (line two) Tj ET"
RECT = b"100 100 200 50 re f"


def test_text_is_extracted_from_a_simple_pdf():
    raw = _pdf([SIMPLE_TEXT])
    text, pages = extract_text(raw)
    assert pages == 1
    assert "Hello world" in text


def test_tj_array_and_newline_operator():
    raw = _pdf([TWO_STRINGS])
    text, _ = extract_text(raw)
    assert "First" in text and "Second" in text
    raw = _pdf([NEWLINE_OP])
    text, _ = extract_text(raw)
    assert "line one" in text and "line two" in text


def test_multiple_pages_are_counted_and_joined():
    raw = _pdf([SIMPLE_TEXT, TWO_STRINGS, NEWLINE_OP])
    text, pages = extract_text(raw)
    assert pages == 3
    assert "Hello world" in text and "First" in text and "line two" in text


def test_escaped_parentheses_are_unescaped():
    raw = _pdf([b"BT (a \\(paren\\) b) Tj ET"])
    text, _ = extract_text(raw)
    assert "a (paren) b" in text


def test_render_pages_makes_a_png_for_a_page_with_a_rectangle():
    raw = _pdf([RECT])
    images = render_pages(raw)
    assert len(images) == 1
    assert images[0].startswith(b"\x89PNG\r\n\x1a\n")


def test_render_pages_skips_pages_with_nothing_drawable():
    raw = _pdf([SIMPLE_TEXT, RECT])
    images = render_pages(raw)
    assert len(images) == 1  # only the rectangle page renders


def test_read_pdf_gives_text_and_images_together():
    raw = _pdf([SIMPLE_TEXT, RECT])
    result = read_pdf(raw)
    assert isinstance(result, PdfRead)
    assert result.error == ""
    assert "Hello world" in result.text
    assert result.pages == 2
    assert len(result.images) == 1


def test_read_pdf_refuses_non_pdfs_without_raising():
    result = read_pdf(b"not a pdf at all")
    assert result.text == "" and result.images == [] and "not a PDF" in result.error
    result = read_pdf(b"")
    assert result.error == "empty file"


def test_read_pdf_refuses_huge_files():
    result = read_pdf(b"%PDF-" + b"0" * (21 * 1024 * 1024))
    assert result.error == "file is over 20 MB"


def test_read_pdf_survives_garbage_inside_a_pdf():
    raw = _pdf([b"\x00\x01\x02 garbage (still ok) Tj \xff\xfe"])
    result = read_pdf(raw)
    assert "still ok" in result.text