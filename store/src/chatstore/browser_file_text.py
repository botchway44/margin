"""A text copy of a downloaded .xlsx or .docx, next to the file, made with the standard library only (docs/plans/browser-downloads.md, point 8).

Nothing here runs or opens anything: a ZIP-based file is read member by member, and only the members that hold the words. The caps stop a zip bomb and a huge sheet:
50 MB unpacked in all, 2 MB of text, 20 sheets. A part with a DOCTYPE or an entity is refused (no entity tricks). The copy starts with the file's size and, for each
sheet, its rows and columns, and says so when it was cut. Every sheet is CSV with its name. The text is data from a stranger: reads of it go through the fence.
"""

from __future__ import annotations

import csv
import io
import re
import zipfile
from pathlib import Path
from xml.etree import ElementTree as ET

MAX_UNPACKED = 50 * 1024 * 1024
MAX_TEXT = 2 * 1024 * 1024
MAX_SHEETS = 20
MAX_MEMBERS = 5000
_NS_MAIN = "{http://schemas.openxmlformats.org/spreadsheetml/2006/main}"
_NS_REL = "{http://schemas.openxmlformats.org/officeDocument/2006/relationships}"
_NS_PKG = "{http://schemas.openxmlformats.org/package/2006/relationships}"
_NS_W = "{http://schemas.openxmlformats.org/wordprocessingml/2006/main}"
_CELL = re.compile(r"([A-Z]+)(\d+)")
CUT = "\n[cut off: the text copy stops at 2 MB]\n"


class NoTextCopy(Exception):
    """The file cannot be turned into text safely; the message is one plain sentence."""


def _size_text(size: int) -> str:
    if size < 1024:
        return f"{size} bytes"
    if size < 1024 * 1024:
        return f"{size / 1024:.0f} KB"
    return f"{size / (1024 * 1024):.1f} MB"


def _open(path: Path) -> zipfile.ZipFile:
    try:
        archive = zipfile.ZipFile(path)
    except (zipfile.BadZipFile, OSError, ValueError, NotImplementedError) as error:
        raise NoTextCopy("no text copy: the file could not be read as a document") from error
    infos = archive.infolist()
    if len(infos) > MAX_MEMBERS or sum(info.file_size for info in infos) > MAX_UNPACKED:
        archive.close()
        raise NoTextCopy("no text copy: the file unpacks to over 50 MB")
    return archive


def _member(archive: zipfile.ZipFile, name: str) -> bytes | None:
    """One member's bytes, read at most up to what is declared; None when it is not there."""
    try:
        info = archive.getinfo(name)
    except KeyError:
        return None
    with archive.open(info) as handle:
        data = handle.read(info.file_size + 1)
    if len(data) > info.file_size or len(data) > MAX_UNPACKED:
        raise NoTextCopy("no text copy: the file unpacks to over 50 MB")  # a member that lies about its size
    return data


def _xml(data: bytes) -> ET.Element:
    head = data[:4096].lower()
    if b"<!doctype" in head or b"<!entity" in head:
        raise NoTextCopy("no text copy: the document holds markup that is not allowed")
    try:
        return ET.fromstring(data)
    except ET.ParseError as error:
        raise NoTextCopy("no text copy: the document could not be read") from error


def _column(letters: str) -> int:
    number = 0
    for ch in letters:
        number = number * 26 + (ord(ch) - 64)
    return number - 1


def _shared(archive: zipfile.ZipFile) -> list[str]:
    data = _member(archive, "xl/sharedStrings.xml")
    if data is None:
        return []
    return ["".join(t.text or "" for t in si.iter(f"{_NS_MAIN}t")) for si in _xml(data).iter(f"{_NS_MAIN}si")]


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


def _row_of(row: ET.Element, strings: list[str]) -> list[str]:
    cells: dict[int, str] = {}
    for position, cell in enumerate(row.iter(f"{_NS_MAIN}c")):
        match = _CELL.fullmatch(cell.get("r", ""))
        index = _column(match.group(1)) if match else position
        kind = cell.get("t", "")
        value = cell.find(f"{_NS_MAIN}v")
        if kind == "inlineStr":
            text = "".join(t.text or "" for t in cell.iter(f"{_NS_MAIN}t"))
        elif kind == "s" and value is not None and (value.text or "").isdigit() and int(value.text or "0") < len(strings):
            text = strings[int(value.text or "0")]
        else:
            text = (value.text or "") if value is not None else ""
        if index < 16384:
            cells[index] = text
    return [cells.get(i, "") for i in range(max(cells) + 1)] if cells else []


def _rows(data: bytes, strings: list[str], budget: int) -> tuple[list[list[str]], int, int]:
    """(the rows that fit in `budget` characters, how many rows the sheet has, its widest row). Read as a stream: a huge sheet is never held whole."""
    head = data[:4096].lower()
    if b"<!doctype" in head or b"<!entity" in head:
        raise NoTextCopy("no text copy: the document holds markup that is not allowed")
    kept: list[list[str]] = []
    total = widest = used = 0
    try:
        for _event, element in ET.iterparse(io.BytesIO(data), events=("end",)):
            if element.tag != f"{_NS_MAIN}row":
                continue
            row = _row_of(element, strings)
            element.clear()
            if not row:
                continue
            total += 1
            widest = max(widest, len(row))
            size = sum(len(c) + 1 for c in row)
            if used + size <= budget:
                kept.append(row)
                used += size
    except ET.ParseError as error:
        raise NoTextCopy("no text copy: the document could not be read") from error
    return kept, total, widest


def _csv_text(rows: list[list[str]]) -> str:
    out = io.StringIO()
    csv.writer(out, lineterminator="\n").writerows(rows)
    return out.getvalue()


def xlsx_text(path: Path, name: str, size: int) -> str:
    with _open(path) as archive:
        strings = _shared(archive)
        sheets = _sheet_targets(archive)
        parts = [f"Text copy of {name} ({_size_text(size)}). {len(sheets)} sheets" + (f"; only the first {MAX_SHEETS} are copied." if len(sheets) > MAX_SHEETS else ".")]
        for title, target in sheets[:MAX_SHEETS]:
            data = _member(archive, target)
            left = MAX_TEXT - sum(len(p) for p in parts)
            if left <= 0:
                parts.append("[cut off: the text copy stops at 2 MB]")
                break
            kept, total, columns = _rows(data, strings, left) if data is not None else ([], 0, 0)
            parts.append(f'\nSheet "{title}": {total} rows, {columns} columns\n' + _csv_text(kept) + (f"[cut off: only {len(kept)} of {total} rows fit in 2 MB]\n" if len(kept) < total else ""))
    return _capped("\n".join(parts))


def docx_text(path: Path, name: str, size: int) -> str:
    with _open(path) as archive:
        data = _member(archive, "word/document.xml")
        if data is None:
            raise NoTextCopy("no text copy: the document has no text part")
        lines: list[str] = []
        for paragraph in _xml(data).iter(f"{_NS_W}p"):
            pieces: list[str] = []
            for node in paragraph.iter():
                if node.tag == f"{_NS_W}t":
                    pieces.append(node.text or "")
                elif node.tag == f"{_NS_W}tab":
                    pieces.append("\t")
                elif node.tag in (f"{_NS_W}br", f"{_NS_W}cr"):
                    pieces.append("\n")
            lines.append("".join(pieces))
            if sum(len(x) for x in lines) > MAX_TEXT:
                break
    return _capped(f"Text copy of {name} ({_size_text(size)}), {len(lines)} paragraphs.\n\n" + "\n".join(lines))


def _capped(text: str) -> str:
    encoded = text.encode("utf-8")
    if len(encoded) <= MAX_TEXT:
        return text
    return encoded[:MAX_TEXT].decode("utf-8", "ignore") + CUT


def text_copy(path: Path, kind: str, name: str, size: int) -> str:
    """The text of an .xlsx or .docx, or NoTextCopy with a sentence."""
    if kind == "xlsx":
        return xlsx_text(path, name, size)
    if kind == "docx":
        return docx_text(path, name, size)
    raise NoTextCopy("no text copy for this kind of file")
