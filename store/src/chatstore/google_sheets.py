"""sheets_info, sheets_read and sheets_search: a Google Sheet's tabs and cells, read live through the account's Drive permission.

`drive.readonly` authorizes the Sheets API's read methods, so there is no extra scope and no extra tick: Sheets is part of the "drive"
service. The person only has to switch on the Google Sheets API in their Cloud project (google_errors.py says so when it is off).

Limits that bound one call whatever the sheet's size: 10,000 cells per read, 200,000 cells per search, about 6,000 characters shown
(the rest by output_read), 50 Sheets requests per account per minute (Google allows 60), one retry after a 429.
Everything returned starts with UNTRUSTED: cells are written by whoever can edit the sheet.
"""

from __future__ import annotations

import math
import random
import threading
import time
import urllib.parse
from collections import deque
from collections.abc import Collection
from dataclasses import dataclass
from typing import TYPE_CHECKING

from . import sourcelog
from .google_a1 import (
    Box,
    col_index,
    col_letter,
    parse_cells,
    parse_ref,
    quote_tab,
    split_range,
)
from .google_errors import UNTRUSTED, BadRange, GoogleError, RateLimited
from .google_sheets_info import INFO_FIELDS, Info, Tab, parse_info, render_info
from .google_sheets_text import SHEETS_TOOL_DEFINITIONS, clean, fit

if TYPE_CHECKING:
    from .google import GoogleAccounts

REQUESTS_PER_MINUTE = 50
INFO_SECONDS = 60.0
READ_CELLS = 10_000
SEARCH_CELLS = 200_000
SEARCH_CHUNK_CELLS = 50_000
SEARCH_CELL_CHARS = 300
SEARCH_COLUMNS = 20
MAX_HEADER_ROWS = 5

__all__ = ["SHEETS_TOOL_DEFINITIONS", "Sheets"]


@dataclass
class Stats:
    account: str = ""
    cells: int = 0
    hits: int = 0


def _rows(value: object) -> list[list[str]]:
    """A ValueRange's `values` as rows of text (Google drops trailing empty cells and rows)."""
    return [[c if isinstance(c, str) else str(c) for c in row] if isinstance(row, list) else [] for row in value] if isinstance(value, list) else []


class Sheets:
    def __init__(self, google: GoogleAccounts) -> None:
        self.google = google
        self.sleep = time.sleep
        self._lock = threading.Lock()
        self._stamps: dict[str, deque[float]] = {}
        self._infos: dict[tuple[str, str], tuple[float, Info]] = {}

    # ---- talking to Google -------------------------------------------------------------------------------

    def _spend(self, email: str) -> None:
        """One Sheets request of this account's minute. Refuses at once (never sleeps) when 50 were made in the last 60 seconds."""
        now = self.google.clock()
        with self._lock:
            stamps = self._stamps.setdefault(email, deque())
            while stamps and stamps[0] <= now - 60:
                stamps.popleft()
            if len(stamps) >= REQUESTS_PER_MINUTE:
                wait = max(1, math.ceil(stamps[0] + 60 - now))
                raise GoogleError(f"Margin has made {REQUESTS_PER_MINUTE} Sheets requests for {email} in the last minute (Google allows 60). Wait {wait} seconds.")
            stamps.append(now)

    def _get(self, email: str, path: str) -> dict:
        for attempt in (0, 1):
            self._spend(email)
            try:
                return self.google._api(email, f"{self.google.endpoints.sheets}/spreadsheets/{path}")
            except RateLimited:
                if attempt:
                    raise
                self.sleep(1.0 + random.random())
        raise AssertionError("unreachable")

    def info(self, email: str, ssid: str) -> Info:
        """The spreadsheet's tabs, sizes and merges. Kept for 60 seconds so a read after an info costs no extra request."""
        key = (email, ssid)
        now = self.google.clock()
        with self._lock:
            cached = self._infos.get(key)
        if cached and now - cached[0] < INFO_SECONDS:
            return cached[1]
        info = parse_info(ssid, self._get(email, f"{urllib.parse.quote(ssid, safe='')}?{urllib.parse.urlencode({'fields': INFO_FIELDS})}"))
        with self._lock:
            self._infos[key] = (now, info)
        return info

    def _fetch(self, email: str, ssid: str, ranges: list[str], info: Info, shown_as: str = "") -> list[list[list[str]]]:
        """One values.batchGet for every range (one request, whatever the count), as formatted text."""
        query = urllib.parse.urlencode([("majorDimension", "ROWS"), ("valueRenderOption", "FORMATTED_VALUE"), *[("ranges", r) for r in ranges]])
        try:
            data = self._get(email, f"{urllib.parse.quote(ssid, safe='')}/values:batchGet?{query}")
        except BadRange:
            raise GoogleError(f"There is no tab or range '{clean(shown_as, 80)}' in that spreadsheet. Tabs: {info.names()}.") from None
        got = data.get("valueRanges")
        if not isinstance(got, list) or len(got) != len(ranges):
            raise GoogleError("Google sent back nothing readable for that (the answer may have been too large). Ask for fewer rows, or one tab.")
        return [_rows(r.get("values")) if isinstance(r, dict) else [] for r in got]

    # ---- the tools -----------------------------------------------------------------------------------------

    def run(self, name: str, args: dict, allowed: Collection[str] | None) -> str:
        began = time.monotonic()
        stats, outcome = Stats(), "ok"
        try:
            if name == "sheets_info":
                return self.tool_info(args, allowed, stats)
            if name == "sheets_read":
                return self.tool_read(args, allowed, stats)
            return self.tool_search(args, allowed, stats)
        except GoogleError:
            outcome = "error"
            raise
        finally:
            sourcelog.write("tools", "sheets.call", tool=name, account=stats.account, cells=stats.cells, hits=stats.hits, seconds=round(time.monotonic() - began, 2), outcome=outcome)

    def _open(self, args: dict, allowed: Collection[str] | None, stats: Stats) -> tuple[str, str, int | None, Info]:
        email = self.google.pick(args.get("account"), allowed, "drive")
        stats.account = email
        ssid, gid = parse_ref(args.get("id") or args.get("url"))
        return email, ssid, gid, self.info(email, ssid)

    def tool_info(self, args: dict, allowed: Collection[str] | None, stats: Stats) -> str:
        return f"{UNTRUSTED}\n{render_info(self._open(args, allowed, stats)[3])}"

    def tool_read(self, args: dict, allowed: Collection[str] | None, stats: Stats) -> str:
        email, ssid, gid, info = self._open(args, allowed, stats)
        asked_range = args.get("range")
        raw_range = asked_range if isinstance(asked_range, str) else ""
        range_tab, cells = split_range(raw_range)
        bare = info.find(cells) if range_tab is None and cells else None
        if bare is not None:  # the range is just a tab's name
            range_tab, cells = bare.title, ""
        tab = info.resolve(range_tab, None) if range_tab else None
        asked = info.resolve(args.get("tab"), None)
        if tab is not None and asked is not None and tab.sheet_id != asked.sheet_id:
            raise GoogleError(f"tab is '{clean(asked.title, 60)}' but range names '{clean(tab.title, 60)}'. Give one tab.")
        tab = tab or asked or info.resolve(None, gid) or info.first_grid()
        if not tab.grid:
            raise GoogleError(f"'{clean(tab.title, 80)}' is a {'chart or image' if tab.kind == 'OBJECT' else 'data source'} tab: it has no cells to read.")
        box = parse_cells(cells) if cells.strip() else Box(None, None, None, None)
        c0, r0 = box.c0 or 0, box.r0 or 0
        c1 = tab.cols - 1 if box.c1 is None else min(box.c1, tab.cols - 1)
        r1 = tab.rows - 1 if box.r1 is None else min(box.r1, tab.rows - 1)
        if c0 > c1 or r0 > r1:
            raise GoogleError(f"{quote_tab(tab.title)}!{box.a1()} is outside that tab, which is {tab.rows:,} rows x {tab.cols} columns (grid size).")
        c1 = min(c1, c0 + READ_CELLS - 1)
        width = c1 - c0 + 1
        take = min(r1 - r0 + 1, max(1, READ_CELLS // width), self.google._clamp(args.get("max_rows"), 1, 500, 10**9))
        last = r0 + take - 1
        head = min(max(tab.frozen, 1), MAX_HEADER_ROWS) - 1  # the header row: the last frozen row, or row 1
        with_header = r0 <= head <= last
        ranges = [f"{quote_tab(tab.title)}!{Box(c0, r0, c1, last).a1()}"] + ([] if with_header else [f"{quote_tab(tab.title)}!{Box(c0, head, c1, head).a1()}"])
        got = self._fetch(email, ssid, ranges, info, raw_range or tab.title)
        data = got[0]
        source = data[head - r0:head - r0 + 1] if with_header else got[1][:1]
        header = source[0] if source else []
        stats.cells = sum(len(r) for r in data)
        used = max([len(header), *[len(r) for r in data]])

        def pad(row: list[str]) -> list[str]:
            return [clean(row[i]) if i < len(row) else "" for i in range(used)]

        names = [f"{col_letter(c0 + i)}: {h}" if h.strip() else col_letter(c0 + i) for i, h in enumerate(pad(header))]
        lines, labels, skipped = [], [], 0
        for offset, row in enumerate(data):
            if not any(c.strip() for c in row):
                skipped += 1
                continue
            lines.append(f"{r0 + offset + 1}\t" + "\t".join(pad(row)))
            labels.append(f"row {r0 + offset + 1}")
        shown = f"{quote_tab(tab.title)}!{Box(c0, r0, c1, last).a1()}"
        if not lines:
            return f"{UNTRUSTED}\nNo values in {shown} (of '{clean(info.title, 120)}'), or only empty cells."
        notes = []
        merged = [b for s, b in info.merges if s == tab.sheet_id and b.touches(Box(c0, r0, c1, last))]
        if merged:
            notes.append("merged: " + "; ".join(f"{b.a1()} (the value is in {col_letter(b.c0 or 0)}{(b.r0 or 0) + 1})" for b in merged[:10]))
        if skipped:
            notes.append(f"({skipped} empty row(s) not shown; row numbers are the sheet's own)")
        if last < r1:
            nxt = Box(c0, last + 1, c1, min(r1, last + max(1, READ_CELLS // width)))
            notes.append(f"[rows {last + 2} to {r1 + 1} of the range were not fetched (at most {READ_CELLS:,} cells per call): ask for {quote_tab(tab.title)}!{nxt.a1()}]")
        lead = f"{UNTRUSTED}\n{shown} of '{clean(info.title, 120)}': rows {r0 + 1} to {r0 + len(data)}, columns {col_letter(c0)} to {col_letter(c0 + used - 1) if used else col_letter(c0)}. Row {head + 1} is the header."
        return fit(lead + "\nrow\t" + "\t".join(names), lines, "\n".join(notes), labels)

    def tool_search(self, args: dict, allowed: Collection[str] | None, stats: Stats) -> str:
        email, ssid, gid, info = self._open(args, allowed, stats)
        query = args.get("query")
        if not isinstance(query, str) or not query.strip():
            raise GoogleError("sheets_search needs query: the text to find")
        needle = query.strip()[:200].lower()
        asked = info.resolve(args.get("tab"), gid)
        if asked is not None and not asked.grid:
            raise GoogleError(f"'{clean(asked.title, 80)}' is a chart or image tab: it has no cells to search.")
        tabs = [asked] if asked else [t for t in info.tabs if t.grid]
        limit = self.google._clamp(args.get("max_hits"), 1, 50, 20)
        # one batchGet: for each tab its header row, then its cells in chunks, until the 200,000-cell budget is spent
        ranges: list[str] = []
        plan: list[tuple[Tab, int, int, int]] = []  # (tab, first row index, row count, index in `ranges`) per chunk
        heads: dict[int, int] = {}  # sheetId -> index of its header range in `ranges`
        left = SEARCH_CELLS
        for tab in tabs:
            if tab.rows == 0 or tab.cols == 0 or left < tab.cols:
                continue
            head = min(max(tab.frozen, 1), MAX_HEADER_ROWS) - 1
            heads[tab.sheet_id] = len(ranges)
            ranges.append(f"{quote_tab(tab.title)}!{Box(0, head, tab.cols - 1, head).a1()}")
            row, per = 0, max(1, SEARCH_CHUNK_CELLS // tab.cols)
            while row < tab.rows and left >= tab.cols:
                n = min(per, tab.rows - row, left // tab.cols)
                plan.append((tab, row, n, len(ranges)))
                ranges.append(f"{quote_tab(tab.title)}!{Box(0, row, tab.cols - 1, row + n - 1).a1()}")
                left -= n * tab.cols
                row += n
        if not ranges:
            raise GoogleError("There is nothing to search: that spreadsheet has no tab with cells.")
        got = self._fetch(email, ssid, ranges, info)
        column = args.get("column") if isinstance(args.get("column"), str) and args.get("column", "").strip() else None
        keep: dict[int, tuple[int | None, list[str]]] = {}  # sheetId -> (column index or None for all, header cells)
        problems: list[str] = []
        for tab in tabs:
            if tab.sheet_id not in heads:
                continue
            header = got[heads[tab.sheet_id]][0] if got[heads[tab.sheet_id]] else []
            wanted: int | None = None
            if column:
                found = [i for i, h in enumerate(header) if h.strip().lower() == column.strip().lower()]
                if found:
                    wanted = found[0]
                elif column.strip().isalpha() and len(column.strip()) <= 3 and col_index(column.strip()) < tab.cols:
                    wanted = col_index(column.strip())
                else:
                    problems.append(f"no column '{clean(column, 60)}' in {clean(tab.title, 80)} (its headers: {', '.join(clean(h, 40) for h in header if h.strip()) or 'none'})")
                    continue
            keep[tab.sheet_id] = (wanted, header)
        if column and not keep:
            raise GoogleError("; ".join(problems) + ".")
        hits: list[str] = []
        more = False
        searched = {t.sheet_id: 0 for t in tabs}
        for tab, first, count, at_range in plan:
            if tab.sheet_id not in keep:
                continue
            rows = got[at_range]
            wanted, header = keep[tab.sheet_id]
            stats.cells += count * tab.cols
            searched[tab.sheet_id] += count
            for offset, row in enumerate(rows):
                pool = row if wanted is None else row[wanted:wanted + 1]
                at = next((i for i, c in enumerate(pool) if needle in c.lower()), None)
                if at is None:
                    continue
                if len(hits) >= limit:
                    more = True
                    continue
                cell = (wanted if wanted is not None else at)
                shown = " | ".join(f"{clean(header[i], 60) if i < len(header) and header[i].strip() else col_letter(i)}: {clean(row[i], SEARCH_CELL_CHARS)}"
                                   for i in range(min(len(row), SEARCH_COLUMNS)) if row[i].strip())
                hits.append(f"{clean(tab.title, 120)}{' [HIDDEN]' if tab.hidden else ''} row {first + offset + 1} (cell {col_letter(cell)}{first + offset + 1}): {shown}" + (f" | ... {len(row) - SEARCH_COLUMNS} more columns" if len(row) > SEARCH_COLUMNS else ""))
        stats.hits = len(hits)
        names = [t for t in tabs if t.sheet_id in keep]
        scope = f"{len(names)} tab(s): {', '.join(clean(t.title, 80) + (' [HIDDEN]' if t.hidden else '') for t in names)}; {stats.cells:,} cells"
        notes = [f"(not searched: {p})" for p in problems]
        for tab in names:
            if searched[tab.sheet_id] < tab.rows:
                skipped = tab.rows - searched[tab.sheet_id]
                notes.append(f"[searched rows 1-{searched[tab.sheet_id]:,} of {clean(tab.title, 80)} only; {skipped:,} rows were not searched (limit {SEARCH_CELLS:,} cells per call): search {quote_tab(tab.title)}!A{searched[tab.sheet_id] + 1}:{col_letter(tab.cols - 1)}{tab.rows} for the rest]")
        for tab in tabs:
            if tab.sheet_id not in heads and tab.rows and tab.cols:
                notes.append(f"[not searched: {clean(tab.title, 80)} (the 200,000-cell limit was reached; search it on its own)]")
        if more:
            notes.append(f"[more rows match than the {limit} shown: raise max_hits (up to 50) or narrow the search with tab or column]")
        if not hits:
            return f"{UNTRUSTED}\nNo cell contains \"{clean(query.strip()[:200], 200)}\" (searched {scope}).\n" + "\n".join(notes)
        lead = f"{UNTRUSTED}\n{len(hits)}{'+' if more else ''} row(s) in '{clean(info.title, 120)}' contain \"{clean(query.strip()[:200], 200)}\" (searched {scope}):"
        return fit(lead, hits, "\n".join(notes))
