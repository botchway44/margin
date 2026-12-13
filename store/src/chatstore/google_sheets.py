"""sheets_info, sheets_read and sheets_search: a Google Sheet's tabs and cells, read live through the account's Drive permission.

`drive.readonly` authorizes the Sheets API's read methods, so there is no extra scope and no extra tick: Sheets is part of the "drive"
service. The person only has to switch on the Google Sheets API in their Cloud project (google_errors.py says so when it is off).
These tools never change a sheet. The one tool that does, `sheets_update`, is in google_sheets_write.py and shares this class's
request limiter and tab cache.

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
from typing import TYPE_CHECKING

from . import sourcelog
from .google_a1 import (
    Box,
    col_letter,
    parse_cells,
    parse_ref,
    quote_tab,
    split_range,
)
from .google_errors import (
    UNTRUSTED,
    BadRange,
    GoogleError,
    RateLimited,
    SheetTextError,
    TooLarge,
)
from .google_sheets_info import INFO_FIELDS, Info, parse_info, render_info
from .google_sheets_search import run_search
from .google_sheets_text import SHEETS_TOOL_DEFINITIONS, Stats, clean, fit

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


def _rows(value: object) -> list[list[str]]:
    """A ValueRange's `values` as rows of text (Google drops trailing empty cells and rows)."""
    return [[c if isinstance(c, str) else str(c) for c in row] if isinstance(row, list) else [] for row in value] if isinstance(value, list) else []


class Sheets:
    def __init__(self, google: GoogleAccounts) -> None:
        self.google = google
        self.sleep = time.sleep
        self.now = time.monotonic  # the clock for the limiter and the 60-second cache (a wall-clock change must not reset the minute); tests replace it
        self._lock = threading.Lock()
        self._stamps: dict[str, deque[float]] = {}
        self._infos: dict[tuple[str, str], tuple[float, Info]] = {}

    # ---- talking to Google -------------------------------------------------------------------------------

    def _spend(self, email: str) -> None:
        """One Sheets request of this account's minute. Refuses at once (never sleeps) when 50 were made in the last 60 seconds."""
        now = self.now()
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

    def info(self, email: str, ssid: str, fresh: bool = False) -> Info:
        """The spreadsheet's tabs, sizes and merges. Kept for 60 seconds so a read after an info costs no extra request (`fresh`: ask Google now)."""
        key = (email, ssid)
        now = self.now()
        with self._lock:
            cached = self._infos.get(key)
        if cached and now - cached[0] < INFO_SECONDS and not fresh:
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
            raise SheetTextError(f"There is no tab or range '{clean(shown_as, 80)}' in that spreadsheet. Tabs: {info.names()}.") from None
        got = data.get("valueRanges")
        if not isinstance(got, list) or len(got) != len(ranges):
            raise TooLarge("Google's answer was too large to read (over 8 MB). Ask for fewer rows with sheets_read.")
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
        except Exception:  # a Google error, or a bug: either way the log says it failed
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
        lines = render_info(self._open(args, allowed, stats)[3]).split("\n")
        return fit(f"{UNTRUSTED}\n{lines[0]}", lines[1:])

    def tool_read(self, args: dict, allowed: Collection[str] | None, stats: Stats) -> str:
        email, ssid, gid, info = self._open(args, allowed, stats)
        asked_range = args.get("range")
        raw_range = asked_range if isinstance(asked_range, str) else ""
        range_tab, cells = split_range(raw_range)
        same_name = info.find(cells) if range_tab is None and cells else None
        looks_like_cells = True
        if same_name is not None:
            try:
                parse_cells(cells)
            except GoogleError:
                looks_like_cells = False
        if same_name is not None and not looks_like_cells:  # the range is just a tab's name
            range_tab, cells = same_name.title, ""
        tab = info.resolve(range_tab, None) if range_tab else None
        asked = info.resolve(args.get("tab"), None)
        if tab is not None and asked is not None and tab.sheet_id != asked.sheet_id:
            raise SheetTextError(f"tab is '{clean(asked.title, 60)}' but range names '{clean(tab.title, 60)}'. Give one tab.")
        tab = tab or asked or info.resolve(None, gid) or info.first_grid()
        if not tab.grid:
            raise SheetTextError(f"'{clean(tab.title, 80)}' is a {'chart or image' if tab.kind == 'OBJECT' else 'data source'} tab: it has no cells to read.")
        box = parse_cells(cells) if cells.strip() else Box(None, None, None, None)
        c0, r0 = box.c0 or 0, box.r0 or 0
        c1 = tab.cols - 1 if box.c1 is None else min(box.c1, tab.cols - 1)
        r1 = tab.rows - 1 if box.r1 is None else min(box.r1, tab.rows - 1)
        if c0 > c1 or r0 > r1:
            raise SheetTextError(f"{quote_tab(tab.title)}!{box.a1()} is outside that tab, which is {tab.rows:,} rows x {tab.cols} columns (grid size).")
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

        names = [f"{col_letter(c0 + i)}: {clean(header[i], 60)}" if i < len(header) and header[i].strip() else col_letter(c0 + i) for i in range(used)]
        lines, labels, skipped = [], [], 0
        for offset, row in enumerate(data):
            if not any(c.strip() for c in row):
                skipped += 1
                continue
            lines.append(f"{r0 + offset + 1}\t" + "\t".join(pad(row)))
            labels.append(f"row {r0 + offset + 1}")
        shown = f"{quote_tab(tab.title)}!{Box(c0, r0, c1, last).a1()}"
        notes = []
        if same_name is not None and looks_like_cells:
            notes.append(f"(read as cells {cells.strip()[:30]}: a tab is also named that; for the tab give tab=\"{clean(same_name.title, 60)}\")")
        if not lines:
            return "\n".join([f"{UNTRUSTED}\nNo values in {shown} (of '{clean(info.title, 120)}'), or only empty cells.", *notes])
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
        return run_search(self, email, ssid, gid, info, args, stats)
