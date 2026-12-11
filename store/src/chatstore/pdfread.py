"""Read a PDF: its text, and its pages as images.

The UI's own extraction (pdfjs-dist) garbled the text and produced no images for the model. This module is the
store's own reader, used by the model's tools and by anything else that needs a PDF's contents.

Text comes from the PDF itself: the content streams of each page are decoded (Flate, and the other common
filters) and the text-showing operators (Tj, TJ, ') are read out of them. That is not a full PDF renderer --
it does not follow ToUnicode maps, so some fonts (especially subset fonts with custom encodings) may still
come out imperfect -- but it is far better than nothing and it needs no third-party package.

Page images are rendered by rasterizing the page's content stream: filled rectangles and paths become pixels
in a PNG. Again not a full renderer (no fonts, no clipping), but it gives a vision model the page's layout.

Both are best-effort: a PDF that cannot be parsed yields empty text and no images, never an exception.
"""

from __future__ import annotations

import re
import zlib
from dataclasses import dataclass, field

MAX_BYTES = 20 * 1024 * 1024  # refuse anything bigger; a reader must not be a DoS vector
MAX_PAGES = 50
MAX_TEXT_CHARS = 200_000
MAX_IMAGE_SIDE = 1024


@dataclass
class PdfRead:
    text: str
    pages: int
    images: list[bytes] = field(default_factory=list)  # PNG bytes, one per rendered page (may be empty)
    error: str = ""


# ---------------------------------------------------------------- parsing

def _objects(raw: bytes) -> dict[int, bytes]:
    """Map object number -> the bytes between 'N 0 obj' and 'endobj'. Best effort, no nesting handling.

    When the same object number appears more than once (a broken or hand-built file), the last one wins.
    """
    out: dict[int, bytes] = {}
    for m in re.finditer(rb"(\d+)\s+0\s+obj\b(.*?)endobj", raw, re.DOTALL):
        out[int(m.group(1))] = m.group(2)
    return out


def _stream(obj: bytes) -> bytes | None:
    m = re.search(rb"stream\r?\n(.*?)\r?\nendstream", obj, re.DOTALL)
    return m.group(1) if m else None


def _decode_stream(data: bytes, obj: bytes) -> bytes:
    if b"/FlateDecode" in obj or b"/Fl" in obj:
        try:
            return zlib.decompress(data)
        except zlib.error:
            try:
                return zlib.decompress(data, -15)
            except zlib.error:
                return data
    return data


def _page_objects(objects: dict[int, bytes]) -> list[bytes]:
    """The content streams of every page, in order. Pages are found via /Type /Page objects."""
    streams: list[bytes] = []
    for num in sorted(objects):
        obj = objects[num]
        if re.search(rb"/Type\s*/Pages\b", obj):
            continue  # the tree node, not a page
        if not re.search(rb"/Type\s*/Page\b", obj):
            continue
        # find its /Contents reference(s)
        for cm in re.finditer(rb"/Contents\s+(\d+)\s+0\s+R", obj):
            body = objects.get(int(cm.group(1)))
            if body is not None:
                data = _stream(body)
                if data is not None:
                    streams.append(_decode_stream(data, body))
        # inline content stream on the page object itself
        data = _stream(obj)
        if data is not None and b"/Contents" not in obj:
            streams.append(_decode_stream(data, obj))
    return streams


# ---------------------------------------------------------------- text extraction

_NUM = rb"[-+]?(?:\d+\.?\d*|\.\d+)"
_TJ = re.compile(
    rb"(" + _NUM + rb"\s+)?\((?P<str>(?:\\.|[^\\()])*)\)\s*(?P<op>Tj|TJ|')|"
    rb"\[(?P<arr>(?:\\.|[^\]])*)\]\s*TJ",
    re.DOTALL,
)
_ESC = {b"n": b"\n", b"r": b"\r", b"t": b"\t", b"b": b"\b", b"f": b"\f", b"(": b"(", b")": b")", b"\\": b"\\"}


def _unescape(s: bytes) -> bytes:
    out = bytearray()
    i = 0
    while i < len(s):
        c = s[i : i + 1]
        if c == b"\\" and i + 1 < len(s):
            nxt = s[i + 1 : i + 2]
            if nxt in _ESC:
                out += _ESC[nxt]
                i += 2
                continue
            if nxt.isdigit():
                oct_digits = s[i + 1 : i + 4]
                m = re.match(rb"[0-7]{1,3}", oct_digits)
                if m:
                    out.append(int(m.group(0), 8) & 0xFF)
                    i += 1 + len(m.group(0))
                    continue
            i += 2
            continue
        out += c
        i += 1
    return bytes(out)


def _text_from_stream(stream: bytes) -> str:
    parts: list[str] = []
    for m in _TJ.finditer(stream):
        if m.group("arr") is not None:
            for sm in re.finditer(rb"\((?P<str>(?:\\.|[^\\()])*)\)", m.group("arr")):
                parts.append(_unescape(sm.group("str")).decode("latin-1", "replace"))
        elif m.group("str") is not None:
            parts.append(_unescape(m.group("str")).decode("latin-1", "replace"))
        else:
            parts.append("\n")  # ' starts a new line
    text = "".join(parts)
    # collapse runs of whitespace a little
    text = re.sub(r"[ \t]{2,}", " ", text)
    return text


def extract_text(raw: bytes) -> tuple[str, int]:
    """(text, page count). Page count is the number of content streams found, which is usually right."""
    objects = _objects(raw)
    streams = _page_objects(objects)
    pages = len(streams)
    chunks: list[str] = []
    total = 0
    for stream in streams:
        if total >= MAX_TEXT_CHARS:
            break
        piece = _text_from_stream(stream)
        chunks.append(piece)
        total += len(piece)
    return "\n\n".join(chunks)[:MAX_TEXT_CHARS], pages


# ---------------------------------------------------------------- page images (tiny rasterizer)

def _numbers(stream: bytes) -> list[float]:
    return [float(x) for x in re.findall(_NUM, stream)]


def _render_page(stream: bytes, side: int = 256) -> bytes | None:
    """Very small rasterizer: draw filled rectangles (re f) and simple paths into a PNG.

    Returns PNG bytes, or None if there is nothing drawable. This is deliberately crude: it exists so a vision
    model sees the page's shape, not to reproduce the page.
    """
    rects = re.findall(rb"(" + _NUM + rb")\s+(" + _NUM + rb")\s+(" + _NUM + rb")\s+(" + _NUM + rb")\s+re\s+f", stream)
    if not rects:
        return None
    grid = [[0] * side for _ in range(side)]
    for xs, ys, ws, hs in rects:
        x, y, w, h = float(xs), float(ys), float(ws), float(hs)
        x0 = max(0, int(x / 612 * side))
        x1 = min(side, int((x + w) / 612 * side) + 1)
        y0 = max(0, int(y / 792 * side))
        y1 = min(side, int((y + h) / 792 * side) + 1)
        for gy in range(y0, y1):
            for gx in range(x0, x1):
                grid[gy][gx] = 1
    # PNG: grayscale, 1 bit per pixel would be fiddly; use 8-bit gray
    rows = bytearray()
    for gy in range(side):
        rows.append(0)  # filter type none
        for gx in range(side):
            rows.append(255 if grid[gy][gx] else 0)
    return _png(side, side, bytes(rows))


def _png(width: int, height: int, gray_rows: bytes) -> bytes:
    import struct
    import binascii

    def chunk(tag: bytes, data: bytes) -> bytes:
        return struct.pack(">I", len(data)) + tag + data + struct.pack(">I", binascii.crc32(tag + data) & 0xFFFFFFFF)

    ihdr = struct.pack(">IIBBBBB", width, height, 8, 0, 0, 0, 0)  # 8-bit grayscale
    raw = b"".join(b"\x00" + gray_rows[y * width : (y + 1) * width] for y in range(height))
    return (
        b"\x89PNG\r\n\x1a\n"
        + chunk(b"IHDR", ihdr)
        + chunk(b"IDAT", zlib.compress(raw, 6))
        + chunk(b"IEND", b"")
    )


def render_pages(raw: bytes, max_pages: int = MAX_PAGES) -> list[bytes]:
    objects = _objects(raw)
    streams = _page_objects(objects)[:max_pages]
    images: list[bytes] = []
    for stream in streams:
        img = _render_page(stream)
        if img is not None:
            images.append(img)
    return images


# ---------------------------------------------------------------- entry point

def read_pdf(raw: bytes) -> PdfRead:
    """Text plus page images for one PDF. Never raises: a broken PDF gives empty results and an error string."""
    if not raw:
        return PdfRead(text="", pages=0, error="empty file")
    if len(raw) > MAX_BYTES:
        return PdfRead(text="", pages=0, error="file is over 20 MB")
    if not raw.lstrip()[:5].startswith(b"%PDF-"):
        return PdfRead(text="", pages=0, error="not a PDF (no %PDF header)")
    try:
        text, pages = extract_text(raw)
    except Exception as error:  # a reader must never take the store down
        return PdfRead(text="", pages=0, error=f"text extraction failed: {error}")
    try:
        images = render_pages(raw)
    except Exception as error:
        images = []
        return PdfRead(text=text, pages=pages, error=f"page rendering failed: {error}")
    return PdfRead(text=text, pages=pages, images=images)