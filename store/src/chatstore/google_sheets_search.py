"""sheets_search: find rows that contain some text, in one tab or every tab, in as few Google requests as the size allows.

The cells to scan are planned first (for each tab its header row, then its cells in chunks of at most 50,000 cells, up to 200,000 cells
in all), grouped into requests of about 50,000 cells so no answer comes near the 8 MB the store reads, and fetched one request at a time.
If one answer is still too large the search stops there and says how far it got.
"""

from __future__ import annotations

from dataclasses import dataclass
from typing import TYPE_CHECKING

from .google_a1 import Box, col_index, col_letter, quote_tab
from .google_errors import UNTRUSTED, GoogleError, SheetTextError, TooLarge
from .google_sheets_info import Info, Tab
from .google_sheets_text import Stats, clean, fit

if TYPE_CHECKING:
    from .google_sheets import Sheets

SEARCH_CELLS = 200_000
BATCH_CELLS = 50_000
SEARCH_CELL_CHARS = 300
SEARCH_COLUMNS = 20
MAX_HEADER_ROWS = 5
LISTED_TABS = 20
LISTED_NOTES = 10


@dataclass(frozen=True)
class Item:
    tab: Tab
    first: int  # first row index of the chunk; -1 for the header row
    count: int  # rows
    range: str

    @property
    def cells(self) -> int:
        return self.count * self.tab.cols


def header_index(tab: Tab) -> int:
    return min(max(tab.frozen, 1), MAX_HEADER_ROWS) - 1


def plan(tabs: list[Tab]) -> tuple[list[Item], dict[int, int]]:
    """The ranges to fetch, in order, and how many rows of each tab are planned (the 200,000-cell budget may stop short of the end)."""
    items: list[Item] = []
    planned: dict[int, int] = {}
    left = SEARCH_CELLS
    for tab in tabs:
        if tab.rows == 0 or tab.cols == 0 or left < tab.cols:
            continue
        head = header_index(tab)
        items.append(Item(tab, -1, 1, f"{quote_tab(tab.title)}!{Box(0, head, tab.cols - 1, head).a1()}"))
        row, per = 0, max(1, BATCH_CELLS // tab.cols)
        while row < tab.rows and left >= tab.cols:
            n = min(per, tab.rows - row, left // tab.cols)
            items.append(Item(tab, row, n, f"{quote_tab(tab.title)}!{Box(0, row, tab.cols - 1, row + n - 1).a1()}"))
            left -= n * tab.cols
            row += n
        planned[tab.sheet_id] = row
    return items, planned


def batches(items: list[Item]) -> list[list[Item]]:
    out: list[list[Item]] = []
    size = 0
    for item in items:
        if not out or (size + item.cells > BATCH_CELLS and item.first >= 0):
            out.append([])
            size = 0
        out[-1].append(item)
        size += item.cells
    return out


def _column_for(header: list[str], column: str, tab: Tab) -> int | None:
    named = [i for i, h in enumerate(header) if h.strip().lower() == column.strip().lower()]
    if named:
        return named[0]
    letters = column.strip()
    return col_index(letters) if letters.isalpha() and len(letters) <= 3 and col_index(letters) < tab.cols else None


def run_search(sheets: Sheets, email: str, ssid: str, gid: int | None, info: Info, args: dict, stats: Stats) -> str:
    query = args.get("query")
    if not isinstance(query, str) or not query.strip():
        raise GoogleError("sheets_search needs query: the text to find")
    text = query.strip()[:200]
    needle = text.lower()
    asked = info.resolve(args.get("tab"), gid)
    if asked is not None and not asked.grid:
        raise SheetTextError(f"'{clean(asked.title, 80)}' is a chart or image tab: it has no cells to search.")
    tabs = [asked] if asked else [t for t in info.tabs if t.grid]
    limit = sheets.google._clamp(args.get("max_hits"), 1, 50, 20)
    raw_column = args.get("column")
    column = raw_column.strip() if isinstance(raw_column, str) and raw_column.strip() else None
    items, planned = plan(tabs)
    if not items:
        raise GoogleError("There is nothing to search: that spreadsheet has no tab with cells.")

    keep: dict[int, tuple[int | None, list[str]]] = {}  # sheetId -> (the one column to look in, or None for all; the header cells)
    problems: list[str] = []
    hits: list[str] = []
    searched = {t.sheet_id: 0 for t in tabs}
    more = False
    stopped = ""
    for group in batches(items):
        try:
            got = sheets._fetch(email, ssid, [i.range for i in group], info)
        except TooLarge:
            if not keep and not hits:
                raise
            stopped = "Google's answer for the next part was too large to read, so the search stopped there."
            break
        for item, rows in zip(group, got):
            tab = item.tab
            if item.first < 0:
                header = rows[0] if rows else []
                wanted = None
                if column is not None:
                    wanted = _column_for(header, column, tab)
                    if wanted is None:
                        problems.append(f"no column '{clean(column, 60)}' in {clean(tab.title, 80)} (its headers: {', '.join(clean(h, 40) for h in header if h.strip()) or 'none'})")
                        continue
                keep[tab.sheet_id] = (wanted, header)
                continue
            if tab.sheet_id not in keep:
                continue
            wanted, header = keep[tab.sheet_id]
            stats.cells += item.cells
            searched[tab.sheet_id] += item.count
            for offset, row in enumerate(rows):
                number = item.first + offset
                if number <= header_index(tab):  # the header rows name the columns; they are not data
                    continue
                pool = row if wanted is None else row[wanted:wanted + 1]
                at = next((i for i, c in enumerate(pool) if needle in c.lower()), None)
                if at is None:
                    continue
                if len(hits) >= limit:
                    more = True
                    continue
                cell = wanted if wanted is not None else at
                shown = " | ".join(f"{clean(header[i], 60) if i < len(header) and header[i].strip() else col_letter(i)}: {clean(row[i], SEARCH_CELL_CHARS)}"
                                   for i in range(min(len(row), SEARCH_COLUMNS)) if row[i].strip())
                hits.append(f"{clean(tab.title, 120)}{' [HIDDEN]' if tab.hidden else ''} row {number + 1} (cell {col_letter(cell)}{number + 1}): {shown}"
                            + (f" | ... {len(row) - SEARCH_COLUMNS} more columns" if len(row) > SEARCH_COLUMNS else ""))
    if column and not any(i.tab.sheet_id in keep for i in items):
        raise SheetTextError("; ".join(problems) + ".")
    stats.hits = len(hits)
    names = [t for t in tabs if t.sheet_id in keep and searched[t.sheet_id] > 0]
    listed = ", ".join(clean(t.title, 80) + (" [HIDDEN]" if t.hidden else "") for t in names[:LISTED_TABS]) + (f", and {len(names) - LISTED_TABS} more" if len(names) > LISTED_TABS else "")
    scope = f"{len(names)} tab(s): {listed}; {stats.cells:,} cells"
    notes = [f"(not searched: {p})" for p in problems]
    for tab in names:
        if searched[tab.sheet_id] < tab.rows:
            done = searched[tab.sheet_id]
            cols = col_letter(tab.cols - 1)
            notes.append(f"[searched rows 1-{done:,} of {clean(tab.title, 80)} only; {tab.rows - done:,} rows were not searched (limit {SEARCH_CELLS:,} cells per call): search {quote_tab(tab.title)}!A{done + 1}:{cols}{tab.rows} for the rest]")
    notes += [f"[not searched: {clean(t.title, 80)} (the {SEARCH_CELLS:,}-cell limit was reached; search it on its own)]" for t in tabs if t.sheet_id not in planned and t.rows and t.cols]
    notes += [f"[not searched: {clean(t.title, 80)} (the search stopped before it; search it on its own)]" for t in tabs if t.sheet_id in keep and searched[t.sheet_id] == 0 and t.rows and t.cols]
    if stopped:
        notes.append(f"[{stopped}]")
    if more:
        notes.append(f"[more rows match than the {limit} shown: raise max_hits (up to 50) or narrow the search with tab or column]")
    if len(notes) > LISTED_NOTES:
        notes = [*notes[:LISTED_NOTES], f"[and {len(notes) - LISTED_NOTES} more notes]"]
    quoted = clean(text, 200)
    if not hits:
        return fit(f"{UNTRUSTED}\nNo cell contains \"{quoted}\" (searched {scope}).", notes)
    return fit(f"{UNTRUSTED}\n{len(hits)}{'+' if more else ''} row(s) in '{clean(info.title, 120)}' contain \"{quoted}\" (searched {scope}):", hits, "\n".join(notes))
