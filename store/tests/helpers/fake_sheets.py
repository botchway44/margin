"""The Google Sheets API on the fake Google (fake_google.py): spreadsheets.get, values:batchGet and values:batchUpdate, shaped like Google's real answers.

It parses A1 ranges itself (quoted tab names with '' for a quote, a bare tab name, A:C, 5:10), returns FORMATTED_VALUE text, and drops
trailing empty cells and rows the way Google does ("For output, empty trailing rows and columns will not be included").
"""

from __future__ import annotations

import re
from dataclasses import dataclass, field
from urllib.parse import unquote

CELLS = re.compile(r"^([A-Za-z]*)(\d*)(?::([A-Za-z]*)(\d*))?$")


@dataclass
class FakeTab:
    sheet_id: int
    title: str
    data: list[list[str]] = field(default_factory=list)
    rows: int | None = None  # the grid's size (defaults to the data's)
    cols: int | None = None
    hidden: bool = False
    kind: str = "GRID"
    frozen: int = 0
    merges: list[tuple[int, int, int, int]] = field(default_factory=list)  # (startRow, endRow exclusive, startCol, endCol exclusive)
    protected: list[tuple[tuple[int, int, int, int], str]] = field(default_factory=list)
    underlying: dict[tuple[int, int], object] = field(default_factory=dict)  # (row, col) -> what valueRenderOption=FORMULA returns (a formula, a number, a bool); a cell not here returns its shown text


@dataclass
class FakeSheet:
    title: str
    tabs: list[FakeTab]
    zone: str = "Africa/Accra"
    view_only: bool = False  # the account can read but not edit: every write answers 403 PERMISSION_DENIED
    write_limit: int | None = None  # only this many cells are written, then the request answers 500 (a batch that stops half way)
    writes: list[dict] = field(default_factory=list)  # every values:batchUpdate body, as received


def col_index(letters: str) -> int:
    n = 0
    for ch in letters.upper():
        n = n * 26 + ord(ch) - 64
    return n - 1


def split(text: str) -> tuple[str | None, str]:
    if text.startswith("'"):
        name, i = "", 1
        while True:
            if text[i] == "'":
                if text[i + 1:i + 2] == "'":
                    name += "'"
                    i += 2
                    continue
                break
            name += text[i]
            i += 1
        return name, text[i + 2:]
    if "!" in text:
        name, _, rest = text.rpartition("!")
        return name, rest
    return None, text


def grid_range(tab: FakeTab, box: tuple[int, int, int, int]) -> dict:
    return {"sheetId": tab.sheet_id, "startRowIndex": box[0], "endRowIndex": box[1], "startColumnIndex": box[2], "endColumnIndex": box[3]}


def sheet_resource(sheet: FakeSheet, ssid: str) -> dict:
    tabs = []
    for i, t in enumerate(sheet.tabs):
        props: dict = {"sheetId": t.sheet_id, "title": t.title, "index": i, "sheetType": t.kind}
        if t.hidden:
            props["hidden"] = True
        if t.kind == "GRID":
            props["gridProperties"] = {"rowCount": t.rows if t.rows is not None else len(t.data), "columnCount": t.cols if t.cols is not None else max((len(r) for r in t.data), default=0)}
            if t.frozen:
                props["gridProperties"]["frozenRowCount"] = t.frozen
        entry: dict = {"properties": props}
        if t.merges:
            entry["merges"] = [grid_range(t, m) for m in t.merges]
        if t.protected:
            entry["protectedRanges"] = [{"range": grid_range(t, box), "description": text} for box, text in t.protected]
        tabs.append(entry)
    return {"spreadsheetId": ssid, "properties": {"title": sheet.title, "locale": "en_GB", "timeZone": sheet.zone}, "sheets": tabs}


def values_for(sheet: FakeSheet, text: str, render: str = "FORMATTED_VALUE") -> dict | None:
    """A ValueRange for one A1 range, or None when it cannot be parsed (Google answers 400 then). `render` FORMULA gives a formula as its text and a number as a number."""
    name, cells = split(text)
    by_name = {t.title: t for t in sheet.tabs}
    if name is None and cells in by_name:
        name, cells = cells, ""
    tab = by_name.get(name) if name is not None else sheet.tabs[0]
    if tab is None or tab.kind != "GRID":
        return None
    match = CELLS.match(cells)
    if match is None:
        return None
    l0, n0, l1, n1 = match.groups()
    if l1 is None:
        l1, n1 = l0, n0
    rows = tab.rows if tab.rows is not None else len(tab.data)
    cols = tab.cols if tab.cols is not None else max((len(r) for r in tab.data), default=0)
    c0, c1 = (col_index(l0) if l0 else 0), (col_index(l1) if l1 else cols - 1)
    r0, r1 = (int(n0) - 1 if n0 else 0), (int(n1) - 1 if n1 else rows - 1)
    if c1 >= cols or r1 >= rows:
        return None  # Google refuses a range outside the grid
    out = []
    for r in range(r0, r1 + 1):
        row = (tab.data[r] if r < len(tab.data) else [])[c0:c1 + 1]
        if render == "FORMULA":
            row = [tab.underlying.get((r, c0 + i), v) for i, v in enumerate(row)]
        while row and row[-1] == "":
            row = row[:-1]
        out.append(row)
    while out and not out[-1]:
        out.pop()
    result: dict = {"range": text, "majorDimension": "ROWS"}
    if out:
        result["values"] = out
    return result


def handle_sheets(handler, sheets: dict[str, FakeSheet], path: str, query: dict[str, list[str]]) -> None:
    parts = path.split("/")  # ["", "v4", "spreadsheets", id, ("values:batchGet")]
    sheet = sheets.get(unquote(parts[3]))
    if sheet is None:
        return handler._json(404, {"error": {"code": 404, "message": "Requested entity was not found.", "status": "NOT_FOUND"}})
    if len(parts) == 4:
        return handler._json(200, sheet_resource(sheet, unquote(parts[3])))
    if len(parts) == 5 and parts[4] == "values:batchGet":
        ranges = query.get("ranges", [])
        render = query.get("valueRenderOption", ["FORMATTED_VALUE"])[0]
        answers = [values_for(sheet, r, render) for r in ranges]
        if any(a is None for a in answers):
            bad = ranges[answers.index(None)]
            return handler._json(400, {"error": {"code": 400, "message": f"Unable to parse range: {bad}", "status": "INVALID_ARGUMENT"}})
        return handler._json(200, {"spreadsheetId": unquote(parts[3]), "valueRanges": answers})
    handler._json(404, {"error": {"message": "no such endpoint"}})


def write_cells(sheet: FakeSheet, body: dict) -> tuple[int, dict]:
    """values:batchUpdate. (status, body). Records the body; RAW stores a value as it is, USER_ENTERED turns "=..." into a formula and "12" into a number."""
    sheet.writes.append(body)
    if sheet.view_only:
        return 403, {"error": {"code": 403, "message": "The caller does not have permission", "status": "PERMISSION_DENIED"}}
    mode = body.get("valueInputOption")
    if mode not in ("RAW", "USER_ENTERED"):
        return 400, {"error": {"code": 400, "message": "Invalid value at 'valueInputOption'", "status": "INVALID_ARGUMENT"}}
    by_name = {t.title: t for t in sheet.tabs}
    plan = []
    for item in body.get("data", []):
        name, cells = split(item["range"])
        tab = by_name.get(name) if name is not None else sheet.tabs[0]
        match = CELLS.match(cells)
        if tab is None or match is None or match.group(3) is not None or not match.group(1) or not match.group(2):
            return 400, {"error": {"code": 400, "message": f"Unable to parse range: {item['range']}", "status": "INVALID_ARGUMENT"}}
        r, c = int(match.group(2)) - 1, col_index(match.group(1))
        rows = tab.rows if tab.rows is not None else len(tab.data)
        cols = tab.cols if tab.cols is not None else max((len(x) for x in tab.data), default=0)
        if r >= rows or c >= cols:
            return 400, {"error": {"code": 400, "message": f"Range ({item['range']}) exceeds grid limits. Max rows: {rows}, max columns: {cols}", "status": "INVALID_ARGUMENT"}}
        for box, note in tab.protected:
            if box[0] <= r < box[1] and box[2] <= c < box[3]:
                return 403, {"error": {"code": 403, "message": f"You are trying to edit a protected cell or object. ({note})", "status": "PERMISSION_DENIED"}}
        plan.append((tab, r, c, item["values"][0][0]))
    done = 0
    for tab, r, c, value in plan:
        if sheet.write_limit is not None and done >= sheet.write_limit:
            return 500, {"error": {"code": 500, "message": "Internal error", "status": "INTERNAL"}}
        while len(tab.data) <= r:
            tab.data.append([])
        while len(tab.data[r]) <= c:
            tab.data[r].append("")
        if isinstance(value, bool):
            tab.data[r][c], tab.underlying[(r, c)] = ("TRUE" if value else "FALSE"), value
        elif mode == "USER_ENTERED" and isinstance(value, str) and value.startswith("="):
            tab.data[r][c], tab.underlying[(r, c)] = "(calculated)", value
        elif mode == "USER_ENTERED" and isinstance(value, str) and re.fullmatch(r"-?\d+(\.\d+)?", value):
            tab.data[r][c], tab.underlying[(r, c)] = value, (float(value) if "." in value else int(value))
        else:
            tab.data[r][c], tab.underlying[(r, c)] = str(value), value
        done += 1
    return 200, {"spreadsheetId": "x", "totalUpdatedRows": done, "totalUpdatedColumns": 1, "totalUpdatedCells": done, "totalUpdatedSheets": 1}
