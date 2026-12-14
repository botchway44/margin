"""A text copy of a downloaded .xlsx or .docx, next to the file, made with the standard library only (docs/plans/browser-downloads.md, point 8).

Nothing here runs or opens anything: a ZIP-based file is read member by member, and only the members that hold the words. The caps stop a zip bomb and a huge sheet:
50 MB unpacked in all, 2 MB of text, 20 sheets, 10 seconds of work. Every part is checked, whole, for a DOCTYPE or an entity before it is parsed (no entity tricks), and a
part that is not in an ASCII-compatible encoding is refused. A sheet and the shared strings are read as a stream and the tree is emptied as it goes, so a tiny file that
declares millions of rows, cells or strings costs neither time nor memory beyond the caps. The copy starts with the file's size and, for each sheet, its rows and columns,
and says so when it was cut. Every sheet is CSV with its name. The text is data from a stranger: reads of it go through the fence.
"""

from __future__ import annotations

import csv
import io
import re
import time
import zipfile
import zlib
from typing import BinaryIO
from xml.etree import ElementTree as ET

MAX_UNPACKED = 50 * 1024 * 1024
MAX_TEXT = 2 * 1024 * 1024
MAX_SHEETS = 20
MAX_MEMBERS = 5000
MAX_SECONDS = 10.0
MAX_EVENTS = 100_000  # start tags between two emptyings of the tree
MAX_DEPTH = 64
MAX_SMALL_PART = 1024 * 1024  # the workbook and its relations: a few lines in any real file
_UNREADABLE = (zlib.error, NotImplementedError, RuntimeError, zipfile.BadZipFile, EOFError, RecursionError, ValueError, OverflowError, KeyError, IndexError)  # ValueError also covers UnicodeDecodeError
MAX_STRINGS = 500_000
MAX_STRING_CHARS = 8 * 1024 * 1024
MAX_CELL_CHARS = 4000
_NS_MAIN = "{http://schemas.openxmlformats.org/spreadsheetml/2006/main}"
_NS_REL = "{http://schemas.openxmlformats.org/officeDocument/2006/relationships}"
_NS_PKG = "{http://schemas.openxmlformats.org/package/2006/relationships}"
_NS_W = "{http://schemas.openxmlformats.org/wordprocessingml/2006/main}"
_CELL = re.compile(r"([A-Z]{1,3})(\d{1,7})")  # XFD1 is the last cell of a sheet: anything longer is not a cell
CUT = "\n[cut off: the text copy stops at 2 MB]\n"


class NoTextCopy(Exception):
    """The file cannot be turned into text safely; the message is one plain sentence."""


class _Clock:
    def __init__(self) -> None:
        self.until = time.monotonic() + MAX_SECONDS

    def check(self) -> None:
        if time.monotonic() > self.until:
            raise NoTextCopy("no text copy: it took too long")


class _Walk:
    """Counts what a streamed part does: how deep it nests, how many tags since the tree was last emptied, and watches the clock. A tiny part that nests a million
    levels or repeats a tag without end is refused instead of being built."""

    def __init__(self, clock: _Clock) -> None:
        self.clock = clock
        self.depth = 0
        self.since = 0
        self.events = 0

    def start(self) -> None:
        self.depth += 1
        self.since += 1
        self._look()
        if self.depth > MAX_DEPTH or self.since > MAX_EVENTS:
            raise NoTextCopy("no text copy: the document is nested or repeated too much to read safely")

    def end(self) -> None:
        self.depth -= 1
        self._look()

    def emptied(self) -> None:
        self.since = 0

    def _look(self) -> None:
        self.events += 1
        if self.events % 1024 == 0:
            self.clock.check()


def _size_text(size: int) -> str:
    if size < 1024:
        return f"{size} bytes"
    if size < 1024 * 1024:
        return f"{size / 1024:.0f} KB"
    return f"{size / (1024 * 1024):.1f} MB"


def _open(handle: BinaryIO) -> zipfile.ZipFile:
    try:
        handle.seek(0, 2)
        end = handle.tell()
        handle.seek(max(0, end - 70_000))
        if b"PK\x06\x07" in handle.read():  # a zip64 end-of-archive locator: sizes the reader below cannot trust
            raise NoTextCopy("no text copy: the file is a kind of zip this copy does not read")
        handle.seek(0)
        archive = zipfile.ZipFile(handle)
    except (zipfile.BadZipFile, OSError, ValueError, NotImplementedError) as error:
        raise NoTextCopy("no text copy: the file could not be read as a document") from error
    infos = archive.infolist()
    names = [info.filename for info in infos]
    if len(infos) > MAX_MEMBERS or sum(info.file_size for info in infos) > MAX_UNPACKED:
        raise NoTextCopy("no text copy: the file unpacks to over 50 MB")
    if len(set(names)) != len(names) or any(info.compress_type not in (zipfile.ZIP_STORED, zipfile.ZIP_DEFLATED) or info.flag_bits & 1 for info in infos):
        raise NoTextCopy("no text copy: the file is not a plain document")  # two parts of one name, an odd compression, or an encrypted part
    return archive


def _member(archive: zipfile.ZipFile, name: str) -> bytes | None:
    """One member's bytes, read at most up to what is declared and checked, whole, for markup that is not allowed; None when it is not there."""
    try:
        info = archive.getinfo(name)
    except KeyError:
        return None
    try:
        with archive.open(info) as part:
            data = part.read(info.file_size + 1)
    except _UNREADABLE + (OSError,) as error:
        raise NoTextCopy("no text copy: the file could not be read as a document") from error
    if len(data) > info.file_size or len(data) > MAX_UNPACKED:
        raise NoTextCopy("no text copy: the file unpacks to over 50 MB")  # a member that lies about its size
    _check_markup(data)
    return data


def _check_markup(data: bytes) -> None:
    body = data[3:] if data.startswith(b"\xef\xbb\xbf") else data
    if body[:64].lstrip()[:1] != b"<":
        raise NoTextCopy("no text copy: the document is not in a readable form")  # (UTF-16 and the like could hide a DOCTYPE from the check below)
    if b"\x00" in body:
        raise NoTextCopy("no text copy: the document is not in a readable form")  # (a UTF-16 part would hide a DOCTYPE from the byte search below)
    low = body.lower()
    if b"<!doctype" in low or b"<!entity" in low:
        raise NoTextCopy("no text copy: the document holds markup that is not allowed")


def _xml(data: bytes) -> ET.Element:
    if len(data) > MAX_SMALL_PART:
        raise NoTextCopy("no text copy: a part of the document is too big for what it should hold")
    try:
        return ET.fromstring(data)
    except ET.ParseError as error:
        raise NoTextCopy("no text copy: the document could not be read") from error


def _column(letters: str) -> int:
    number = 0
    for ch in letters:
        number = number * 26 + (ord(ch) - 64)
    return number - 1


def _shared(archive: zipfile.ZipFile, clock: _Clock) -> list[str]:
    data = _member(archive, "xl/sharedStrings.xml")
    if data is None:
        return []
    strings: list[str] = []
    chars = 0
    root: ET.Element | None = None
    walk = _Walk(clock)
    try:
        for event, element in ET.iterparse(io.BytesIO(data), events=("start", "end")):
            if event == "start":
                walk.start()
                if root is None:
                    root = element
                continue
            walk.end()
            if element.tag == f"{_NS_MAIN}si":
                if len(strings) < MAX_STRINGS and chars < MAX_STRING_CHARS:
                    text = "".join(t.text or "" for t in element.iter(f"{_NS_MAIN}t"))[:MAX_CELL_CHARS]
                    strings.append(text)
                    chars += len(text)
                if root is not None:
                    root.clear()  # nothing already read is kept in the tree
                walk.emptied()
    except ET.ParseError as error:
        raise NoTextCopy("no text copy: the document could not be read") from error
    return strings


def _sheet_targets(archive: zipfile.ZipFile) -> list[tuple[str, str]]:
    book = _member(archive, "xl/workbook.xml")
    rels = _member(archive, "xl/_rels/workbook.xml.rels")
    if book is None or rels is None:
        raise NoTextCopy("no text copy: the workbook has no sheets")
    targets = {rel.get("Id", ""): rel.get("Target", "") for rel in _xml(rels).iter(f"{_NS_PKG}Relationship")}
    found: list[tuple[str, str]] = []
    for sheet in _xml(book).iter(f"{_NS_MAIN}sheet"):
        target = targets.get(sheet.get(f"{_NS_REL}id", ""), "")
        if target:
            found.append((sheet.get("name", "Sheet"), target.lstrip("/") if target.startswith("/") else "xl/" + target))
    return found


def _cells_of(row: ET.Element, strings: list[str]) -> dict[int, str]:
    cells: dict[int, str] = {}
    for position, cell in enumerate(row.iter(f"{_NS_MAIN}c")):
        ref = cell.get("r", "")
        match = _CELL.fullmatch(ref) if len(ref) <= 12 else None
        if ref and match is None:
            raise NoTextCopy("no text copy: a cell has an address that is not one")
        index = _column(match.group(1)) if match else position
        kind = cell.get("t", "")
        value = cell.find(f"{_NS_MAIN}v")
        if kind == "inlineStr":
            text = "".join(t.text or "" for t in cell.iter(f"{_NS_MAIN}t"))
        elif kind == "s" and value is not None and (value.text or "").isdecimal() and (value.text or "").isascii() and len(value.text or "") <= 9:
            at = int(value.text or "0")
            text = strings[at] if at < len(strings) else ""
        elif kind == "s":
            text = ""  # not a number a string can be found by
        else:
            text = (value.text or "") if value is not None else ""
        if index < 16384:
            cells[index] = text[:MAX_CELL_CHARS]
    return cells


def _rows(data: bytes, strings: list[str], budget: int, clock: _Clock) -> tuple[list[list[str]], int, int, bool]:
    """(the rows that fit in `budget` characters, the rows seen, the widest row, whether it stopped early). A row is built only when it fits, and the
    sheet is read as a stream that is emptied as it goes: a row that declares one cell at column XFD costs one entry, not 16,384, until it is shown."""
    kept: list[list[str]] = []
    seen = widest = used = 0
    sheet: ET.Element | None = None
    root: ET.Element | None = None
    walk = _Walk(clock)
    try:
        for event, element in ET.iterparse(io.BytesIO(data), events=("start", "end")):
            if event == "start":
                walk.start()
                if root is None:
                    root = element
                if element.tag == f"{_NS_MAIN}sheetData":
                    sheet = element
                continue
            walk.end()
            if element.tag != f"{_NS_MAIN}row":
                continue
            cells = _cells_of(element, strings)
            anchor = sheet if sheet is not None else root  # rows outside sheetData are emptied away too: memory stays flat
            if anchor is not None:
                anchor.clear()
            walk.emptied()
            if not cells:
                continue
            seen += 1
            width = max(cells) + 1
            widest = max(widest, width)
            size = sum(len(v) for v in cells.values()) + width
            if used + size > budget:
                return kept, seen, widest, True  # the budget is spent: stop counting
            kept.append([cells.get(i, "") for i in range(width)])
            used += size
    except ET.ParseError as error:
        raise NoTextCopy("no text copy: the document could not be read") from error
    return kept, seen, widest, False


def _csv_text(rows: list[list[str]]) -> str:
    out = io.StringIO()
    csv.writer(out, lineterminator="\n").writerows(rows)
    return out.getvalue()


def xlsx_text(handle: BinaryIO, name: str, size: int, clock: _Clock) -> str:
    archive = _open(handle)
    strings = _shared(archive, clock)
    sheets = _sheet_targets(archive)
    parts = [f"Text copy of {name} ({_size_text(size)}). {len(sheets)} sheets" + (f"; only the first {MAX_SHEETS} are copied." if len(sheets) > MAX_SHEETS else ".")]
    for title, target in sheets[:MAX_SHEETS]:
        clock.check()
        data = _member(archive, target)
        left = MAX_TEXT - sum(len(p) for p in parts)
        if left <= 0:
            parts.append("[cut off: the text copy stops at 2 MB]")
            break
        kept, seen, columns, early = _rows(data, strings, left, clock) if data is not None else ([], 0, 0, False)
        more = "+" if early else ""
        parts.append(f'\nSheet "{title}": {seen}{more} rows, {columns} columns\n' + _csv_text(kept) + (f"[cut off: only {len(kept)} rows fit in 2 MB]\n" if early else ""))
    return _capped("\n".join(parts))


def docx_text(handle: BinaryIO, name: str, size: int, clock: _Clock) -> str:
    archive = _open(handle)
    data = _member(archive, "word/document.xml")
    if data is None:
        raise NoTextCopy("no text copy: the document has no text part")
    lines: list[str] = []
    used = 0
    body: ET.Element | None = None
    root: ET.Element | None = None
    walk = _Walk(clock)
    try:
        for event, node in ET.iterparse(io.BytesIO(data), events=("start", "end")):
            if event == "start":
                walk.start()
                if root is None:
                    root = node
                if node.tag == f"{_NS_W}body":
                    body = node
                continue
            walk.end()
            if node.tag != f"{_NS_W}p":
                continue
            pieces: list[str] = []
            for part in node.iter():
                if part.tag == f"{_NS_W}t":
                    pieces.append(part.text or "")
                elif part.tag == f"{_NS_W}tab":
                    pieces.append("\t")
                elif part.tag in (f"{_NS_W}br", f"{_NS_W}cr"):
                    pieces.append("\n")
            line = "".join(pieces)
            lines.append(line)
            used += len(line) + 1
            anchor = body if body is not None else root
            if anchor is not None:
                anchor.clear()  # nothing already read is kept in the tree (a paragraph outside body is emptied away too)
            walk.emptied()
            if used > MAX_TEXT:
                break
    except ET.ParseError as error:
        raise NoTextCopy("no text copy: the document could not be read") from error
    return _capped(f"Text copy of {name} ({_size_text(size)}), {len(lines)} paragraphs.\n\n" + "\n".join(lines))


def _capped(text: str) -> str:
    encoded = text.encode("utf-8")
    if len(encoded) <= MAX_TEXT:
        return text
    return encoded[:MAX_TEXT].decode("utf-8", "ignore") + CUT


def text_copy(handle: BinaryIO, kind: str, name: str, size: int) -> str:
    """The text of an .xlsx or .docx, or NoTextCopy with a sentence."""
    clock = _Clock()
    clock.check()
    try:
        if kind == "xlsx":
            return xlsx_text(handle, name, size, clock)
        if kind == "docx":
            return docx_text(handle, name, size, clock)
    except _UNREADABLE as error:
        raise NoTextCopy("no text copy: the file could not be read as a document") from error
    raise NoTextCopy("no text copy for this kind of file")
